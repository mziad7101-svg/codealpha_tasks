process.env.NODE_ENV = 'test';

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { after, afterEach, before, test } = require('node:test');
const { once } = require('node:events');

const pool = require('../db');
const app = require('../index');

const TEST_DATABASE = 'restaurant_management_test';
let server;
let baseUrl;
let currentFixture;

async function connectToVerifiedTestDatabase() {
    assert.equal(pool.options.database, TEST_DATABASE);

    const client = await pool.connect();
    try {
        const result = await client.query('SELECT current_database() AS database_name');
        assert.equal(result.rows[0].database_name, TEST_DATABASE);
        return client;
    } catch (err) {
        client.release(err);
        throw err;
    }
}

async function assertTestDatabase() {
    const client = await connectToVerifiedTestDatabase();
    client.release();
}

async function setupScenario({ menus, inventory, recipes }) {
    const fixture = {
        token: randomUUID().replaceAll('-', ''),
        menuIds: [],
        inventoryIds: [],
        menuIdByKey: new Map(),
        inventoryIdByKey: new Map(),
        orderIds: [],
        triggerNames: null
    };
    currentFixture = fixture;

    const client = await connectToVerifiedTestDatabase();
    try {
        await client.query('BEGIN');

        for (const item of inventory) {
            const result = await client.query(
                `INSERT INTO inventory (item_name, quantity, unit, low_stock_threshold)
                 VALUES ($1, $2::NUMERIC, $3, 0)
                 RETURNING id`,
                [`${item.name} ${fixture.token}`, item.quantity, item.unit || 'g']
            );
            fixture.inventoryIds.push(result.rows[0].id);
            fixture.inventoryIdByKey.set(item.key, result.rows[0].id);
        }

        for (const item of menus) {
            const result = await client.query(
                `INSERT INTO menu_items (name, price, category, is_available)
                 VALUES ($1, $2::NUMERIC, $3, TRUE)
                 RETURNING id`,
                [`${item.name} ${fixture.token}`, item.price || '5.25', 'Test']
            );
            fixture.menuIds.push(result.rows[0].id);
            fixture.menuIdByKey.set(item.key, result.rows[0].id);
        }

        for (const recipe of recipes) {
            await client.query(
                `INSERT INTO menu_item_ingredients
                    (menu_item_id, inventory_id, quantity_required)
                 VALUES ($1, $2, $3::NUMERIC)`,
                [
                    fixture.menuIdByKey.get(recipe.menu),
                    fixture.inventoryIdByKey.get(recipe.inventory),
                    recipe.quantity
                ]
            );
        }

        await client.query('COMMIT');
    } catch (err) {
        await client.query('ROLLBACK');
        throw err;
    } finally {
        client.release();
    }

    return fixture;
}

async function cleanupScenario() {
    const fixture = currentFixture;
    currentFixture = null;
    if (!fixture) return;

    const client = await connectToVerifiedTestDatabase();
    try {
        if (fixture.triggerNames) {
            await client.query(
                `DROP TRIGGER IF EXISTS ${fixture.triggerNames.trigger} ON public.order_items`
            );
            await client.query(
                `DROP FUNCTION IF EXISTS public.${fixture.triggerNames.function}()`
            );
        }

        await client.query('BEGIN');
        await client.query(
            `DELETE FROM orders AS o
             WHERE o.id = ANY($1::INTEGER[])
                OR EXISTS (
                    SELECT 1 FROM order_items oi
                    WHERE oi.order_id = o.id
                      AND oi.menu_item_id = ANY($2::INTEGER[])
                )`,
            [fixture.orderIds, fixture.menuIds]
        );
        await client.query(
            `DELETE FROM menu_item_ingredients
             WHERE menu_item_id = ANY($1::INTEGER[])
                OR inventory_id = ANY($2::INTEGER[])`,
            [fixture.menuIds, fixture.inventoryIds]
        );
        await client.query('DELETE FROM menu_items WHERE id = ANY($1::INTEGER[])', [fixture.menuIds]);
        await client.query('DELETE FROM inventory WHERE id = ANY($1::INTEGER[])', [fixture.inventoryIds]);
        await client.query('COMMIT');
    } catch (err) {
        await client.query('ROLLBACK');
        throw err;
    } finally {
        client.release();
    }
}

async function orderCount() {
    await assertTestDatabase();
    const result = await pool.query('SELECT COUNT(*)::INTEGER AS count FROM orders');
    return result.rows[0].count;
}

async function inventoryQuantity(inventoryId) {
    await assertTestDatabase();
    const result = await pool.query(
        'SELECT quantity::TEXT AS quantity FROM inventory WHERE id = $1',
        [inventoryId]
    );
    return result.rows[0].quantity;
}

async function inventoryDeduction(initialQuantity, inventoryId) {
    await assertTestDatabase();
    const result = await pool.query(
        `SELECT ($1::NUMERIC - quantity)::NUMERIC(10, 2)::TEXT AS deducted_quantity
         FROM inventory
         WHERE id = $2`,
        [initialQuantity, inventoryId]
    );
    return result.rows[0].deducted_quantity;
}

async function orderItemSubtotal(orderId, menuItemId) {
    await assertTestDatabase();
    const result = await pool.query(
        `SELECT subtotal::TEXT AS subtotal
         FROM order_items
         WHERE order_id = $1 AND menu_item_id = $2`,
        [orderId, menuItemId]
    );
    return result.rows[0].subtotal;
}

async function postOrder(items) {
    await assertTestDatabase();
    const response = await fetch(`${baseUrl}/orders`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ order_type: 'takeaway', items })
    });
    const body = await response.json();
    if (response.status === 201 && body.order?.id) {
        currentFixture.orderIds.push(body.order.id);
    }
    return { status: response.status, body };
}

async function installOrderItemFailureTrigger(menuItemId) {
    const client = await connectToVerifiedTestDatabase();
    const functionName = `test_reject_order_item_${currentFixture.token}`;
    const triggerName = `test_reject_order_item_${currentFixture.token}`;
    currentFixture.triggerNames = { function: functionName, trigger: triggerName };

    try {
        await client.query(`
            CREATE FUNCTION public.${functionName}() RETURNS trigger
            LANGUAGE plpgsql AS $test_function$
            BEGIN
                RAISE EXCEPTION 'Simulated order item failure'
                    USING ERRCODE = '23514';
            END;
            $test_function$;

            CREATE TRIGGER ${triggerName}
            BEFORE INSERT ON public.order_items
            FOR EACH ROW
            WHEN (NEW.menu_item_id = ${Number(menuItemId)})
            EXECUTE FUNCTION public.${functionName}();
        `);
    } finally {
        client.release();
    }
}

before(async () => {
    assert.equal(pool.options.database, TEST_DATABASE);
    await assertTestDatabase();
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
    if (server) {
        await new Promise((resolve, reject) => {
            server.close((err) => err ? reject(err) : resolve());
        });
    }
    await pool.end();
});

afterEach(cleanupScenario);

test('creates an order, deducts its recipe, and preserves the existing response shape', async () => {
    const fixture = await setupScenario({
        menus: [{ key: 'meal', name: 'Test Meal', price: '5.25' }],
        inventory: [{ key: 'ingredient', name: 'Test Ingredient', quantity: '10.00' }],
        recipes: [{ menu: 'meal', inventory: 'ingredient', quantity: '0.50' }]
    });
    const beforeOrders = await orderCount();

    const result = await postOrder([{ menu_item_id: fixture.menuIdByKey.get('meal'), quantity: 2 }]);

    assert.equal(result.status, 201);
    assert.deepEqual(Object.keys(result.body), ['order', 'items']);
    assert.equal(result.body.order.order_type, 'takeaway');
    assert.equal(result.body.order.total_price, '10.50');
    assert.equal(result.body.items.length, 1);
    assert.equal(result.body.items[0].quantity, 2);
    assert.equal(result.body.items[0].menu_item_name.startsWith('Test Meal '), true);
    assert.equal(await inventoryQuantity(fixture.inventoryIdByKey.get('ingredient')), '9.00');
    assert.equal(await orderCount(), beforeOrders + 1);
});

test('rejects a menu item without a recipe and leaves orders and stock unchanged', async () => {
    const fixture = await setupScenario({
        menus: [
            { key: 'configured', name: 'Configured Recipe Meal' },
            { key: 'missing', name: 'Recipe Missing Meal' }
        ],
        inventory: [{ key: 'ingredient', name: 'Configured Ingredient', quantity: '4.00' }],
        recipes: [{ menu: 'configured', inventory: 'ingredient', quantity: '1.00' }]
    });
    const beforeOrders = await orderCount();

    const result = await postOrder([
        { menu_item_id: fixture.menuIdByKey.get('configured'), quantity: 1 },
        { menu_item_id: fixture.menuIdByKey.get('missing'), quantity: 1 }
    ]);

    assert.equal(result.status, 409);
    assert.match(result.body.message, /recipe is not configured/i);
    assert.equal(await inventoryQuantity(fixture.inventoryIdByKey.get('ingredient')), '4.00');
    assert.equal(await orderCount(), beforeOrders);
});

test('aggregates a shared ingredient across all ordered menu items', async () => {
    const fixture = await setupScenario({
        menus: [
            { key: 'first', name: 'Shared Ingredient Meal One' },
            { key: 'second', name: 'Shared Ingredient Meal Two' }
        ],
        inventory: [{ key: 'shared', name: 'Shared Ingredient', quantity: '10.00' }],
        recipes: [
            { menu: 'first', inventory: 'shared', quantity: '0.25' },
            { menu: 'second', inventory: 'shared', quantity: '0.50' }
        ]
    });

    const result = await postOrder([
        { menu_item_id: fixture.menuIdByKey.get('first'), quantity: 2 },
        { menu_item_id: fixture.menuIdByKey.get('second'), quantity: 3 }
    ]);

    assert.equal(result.status, 201);
    assert.equal(await inventoryQuantity(fixture.inventoryIdByKey.get('shared')), '8.00');
});

test('checks all ingredients before deduction when one is insufficient', async () => {
    const fixture = await setupScenario({
        menus: [{ key: 'meal', name: 'Multiple Ingredient Meal' }],
        inventory: [
            { key: 'enough', name: 'Ingredient Enough', quantity: '10.00' },
            { key: 'short', name: 'Ingredient Short', quantity: '0.50' }
        ],
        recipes: [
            { menu: 'meal', inventory: 'enough', quantity: '1.00' },
            { menu: 'meal', inventory: 'short', quantity: '1.00' }
        ]
    });
    const beforeOrders = await orderCount();

    const result = await postOrder([{ menu_item_id: fixture.menuIdByKey.get('meal'), quantity: 1 }]);

    assert.equal(result.status, 409);
    assert.match(result.body.message, /insufficient inventory/i);
    assert.equal(await inventoryQuantity(fixture.inventoryIdByKey.get('enough')), '10.00');
    assert.equal(await inventoryQuantity(fixture.inventoryIdByKey.get('short')), '0.50');
    assert.equal(await orderCount(), beforeOrders);
});

test('rolls back ingredient deductions when order item creation fails', async () => {
    const fixture = await setupScenario({
        menus: [{ key: 'meal', name: 'Rollback Meal' }],
        inventory: [{ key: 'ingredient', name: 'Rollback Ingredient', quantity: '3.00' }],
        recipes: [{ menu: 'meal', inventory: 'ingredient', quantity: '1.25' }]
    });
    const beforeOrders = await orderCount();
    await installOrderItemFailureTrigger(fixture.menuIdByKey.get('meal'));

    const result = await postOrder([{ menu_item_id: fixture.menuIdByKey.get('meal'), quantity: 1 }]);

    assert.equal(result.status, 400);
    assert.equal(await inventoryQuantity(fixture.inventoryIdByKey.get('ingredient')), '3.00');
    assert.equal(await orderCount(), beforeOrders);
});

test('deducts decimal quantities exactly with PostgreSQL NUMERIC arithmetic', async () => {
    const fixture = await setupScenario({
        menus: [{ key: 'meal', name: 'Decimal Ingredient Meal' }],
        inventory: [{ key: 'ingredient', name: 'Decimal Ingredient', quantity: '1.00' }],
        recipes: [{ menu: 'meal', inventory: 'ingredient', quantity: '0.10' }]
    });

    const result = await postOrder([{ menu_item_id: fixture.menuIdByKey.get('meal'), quantity: 3 }]);

    assert.equal(result.status, 201);
    assert.equal(await inventoryQuantity(fixture.inventoryIdByKey.get('ingredient')), '0.70');
});

test('calculates a fractional item subtotal exactly and matches the stored subtotal', async () => {
    const fixture = await setupScenario({
        menus: [{ key: 'meal', name: 'Money Precision Meal', price: '0.10' }],
        inventory: [{ key: 'ingredient', name: 'Money Precision Ingredient', quantity: '5.00' }],
        recipes: [{ menu: 'meal', inventory: 'ingredient', quantity: '0.01' }]
    });

    const result = await postOrder([{
        menu_item_id: fixture.menuIdByKey.get('meal'),
        quantity: 3
    }]);

    assert.equal(result.status, 201);
    assert.equal(result.body.items[0].subtotal, '0.30');
    assert.equal(typeof result.body.items[0].subtotal, 'string');
    assert.equal(
        await orderItemSubtotal(result.body.order.id, fixture.menuIdByKey.get('meal')),
        result.body.items[0].subtotal
    );
});

test('adds different item prices exactly to the order total', async () => {
    const fixture = await setupScenario({
        menus: [
            { key: 'first', name: 'Ten Cent Meal', price: '0.10' },
            { key: 'second', name: 'Twenty Cent Meal', price: '0.20' }
        ],
        inventory: [{ key: 'ingredient', name: 'Combined Money Ingredient', quantity: '5.00' }],
        recipes: [
            { menu: 'first', inventory: 'ingredient', quantity: '0.01' },
            { menu: 'second', inventory: 'ingredient', quantity: '0.01' }
        ]
    });

    const result = await postOrder([
        { menu_item_id: fixture.menuIdByKey.get('first'), quantity: 1 },
        { menu_item_id: fixture.menuIdByKey.get('second'), quantity: 1 }
    ]);

    assert.equal(result.status, 201);
    assert.equal(result.body.order.total_price, '0.30');
    assert.deepEqual(result.body.items.map((item) => item.subtotal), ['0.10', '0.20']);
});

test('accepts the exact DECIMAL(10,2) order total maximum', async () => {
    const fixture = await setupScenario({
        menus: [{ key: 'meal', name: 'Maximum Price Meal', price: '99999999.99' }],
        inventory: [{ key: 'ingredient', name: 'Maximum Price Ingredient', quantity: '1.00' }],
        recipes: [{ menu: 'meal', inventory: 'ingredient', quantity: '0.01' }]
    });

    const result = await postOrder([{
        menu_item_id: fixture.menuIdByKey.get('meal'),
        quantity: 1
    }]);

    assert.equal(result.status, 201);
    assert.equal(result.body.order.total_price, '99999999.99');
    assert.equal(result.body.items[0].subtotal, '99999999.99');
});

test('rejects a total above the maximum without creating an order or deducting stock', async () => {
    const fixture = await setupScenario({
        menus: [{ key: 'meal', name: 'Over Maximum Price Meal', price: '99999999.99' }],
        inventory: [{ key: 'ingredient', name: 'Over Maximum Price Ingredient', quantity: '5.00' }],
        recipes: [{ menu: 'meal', inventory: 'ingredient', quantity: '0.01' }]
    });
    const beforeOrders = await orderCount();

    const result = await postOrder([{
        menu_item_id: fixture.menuIdByKey.get('meal'),
        quantity: 2
    }]);

    assert.equal(result.status, 400);
    assert.equal(await orderCount(), beforeOrders);
    assert.equal(await inventoryQuantity(fixture.inventoryIdByKey.get('ingredient')), '5.00');
});

test('multiplies a larger quantity by a decimal price without losing cents', async () => {
    const fixture = await setupScenario({
        menus: [{ key: 'meal', name: 'Large Quantity Money Meal', price: '0.07' }],
        inventory: [{ key: 'ingredient', name: 'Large Quantity Ingredient', quantity: '200.00' }],
        recipes: [{ menu: 'meal', inventory: 'ingredient', quantity: '0.01' }]
    });

    const result = await postOrder([{
        menu_item_id: fixture.menuIdByKey.get('meal'),
        quantity: 12345
    }]);

    assert.equal(result.status, 201);
    assert.equal(result.body.order.total_price, '864.15');
    assert.equal(result.body.items[0].subtotal, '864.15');
    assert.equal(await inventoryQuantity(fixture.inventoryIdByKey.get('ingredient')), '76.55');
});

test('deducts inventory for the complete restaurant demo menu', async () => {
    const menus = [
        { key: 'burger', name: 'Classic Beef Burger', price: '8.50' },
        { key: 'pizza', name: 'Margherita Pizza', price: '10.00' },
        { key: 'wrap', name: 'Chicken Mozzarella Wrap', price: '7.25' }
    ];
    const inventory = [
        { key: 'ground-beef', name: 'Ground beef', quantity: '2.00', unit: 'kg' },
        { key: 'burger-bun', name: 'Burger bun', quantity: '10.00', unit: 'piece' },
        { key: 'cheddar', name: 'Cheddar', quantity: '1.00', unit: 'kg' },
        { key: 'pizza-dough', name: 'Pizza dough', quantity: '5.00', unit: 'piece' },
        { key: 'tomato-sauce', name: 'Tomato sauce', quantity: '1.00', unit: 'kg' },
        { key: 'mozzarella', name: 'Mozzarella', quantity: '1.00', unit: 'kg' },
        { key: 'chicken', name: 'Chicken breast', quantity: '2.00', unit: 'kg' },
        { key: 'tortilla', name: 'Tortilla', quantity: '10.00', unit: 'piece' }
    ];
    const recipes = [
        { menu: 'burger', inventory: 'ground-beef', quantity: '0.18' },
        { menu: 'burger', inventory: 'burger-bun', quantity: '1.00' },
        { menu: 'burger', inventory: 'cheddar', quantity: '0.03' },
        { menu: 'pizza', inventory: 'pizza-dough', quantity: '1.00' },
        { menu: 'pizza', inventory: 'tomato-sauce', quantity: '0.08' },
        { menu: 'pizza', inventory: 'mozzarella', quantity: '0.12' },
        { menu: 'wrap', inventory: 'chicken', quantity: '0.15' },
        { menu: 'wrap', inventory: 'tortilla', quantity: '1.00' },
        { menu: 'wrap', inventory: 'mozzarella', quantity: '0.02' }
    ];
    const fixture = await setupScenario({ menus, inventory, recipes });

    assert.equal(fixture.menuIds.length, 3);
    assert.equal(fixture.inventoryIds.length, 8);
    assert.equal(recipes.length, 9);

    const result = await postOrder([
        { menu_item_id: fixture.menuIdByKey.get('burger'), quantity: 2 },
        { menu_item_id: fixture.menuIdByKey.get('pizza'), quantity: 1 },
        { menu_item_id: fixture.menuIdByKey.get('wrap'), quantity: 1 }
    ]);

    assert.equal(result.status, 201);
    assert.equal(result.body.order.total_price, '34.25');
    assert.equal(await inventoryQuantity(fixture.inventoryIdByKey.get('ground-beef')), '1.64');
    assert.equal(await inventoryQuantity(fixture.inventoryIdByKey.get('burger-bun')), '8.00');
    assert.equal(await inventoryQuantity(fixture.inventoryIdByKey.get('cheddar')), '0.94');
    assert.equal(await inventoryQuantity(fixture.inventoryIdByKey.get('pizza-dough')), '4.00');
    assert.equal(await inventoryQuantity(fixture.inventoryIdByKey.get('tomato-sauce')), '0.92');
    assert.equal(await inventoryQuantity(fixture.inventoryIdByKey.get('mozzarella')), '0.86');
    assert.equal(await inventoryDeduction('1.00', fixture.inventoryIdByKey.get('mozzarella')), '0.14');
    assert.equal(await inventoryQuantity(fixture.inventoryIdByKey.get('chicken')), '1.85');
    assert.equal(await inventoryQuantity(fixture.inventoryIdByKey.get('tortilla')), '9.00');
});

test('concurrent orders cannot oversell a shared inventory row', async () => {
    const fixture = await setupScenario({
        menus: [{ key: 'meal', name: 'Concurrent Ingredient Meal' }],
        inventory: [{ key: 'ingredient', name: 'Concurrent Ingredient', quantity: '1.00' }],
        recipes: [{ menu: 'meal', inventory: 'ingredient', quantity: '1.00' }]
    });
    const beforeOrders = await orderCount();
    const item = { menu_item_id: fixture.menuIdByKey.get('meal'), quantity: 1 };

    const results = await Promise.all([postOrder([item]), postOrder([item])]);
    const statuses = results.map((result) => result.status).sort();

    assert.deepEqual(statuses, [201, 409]);
    assert.equal(await inventoryQuantity(fixture.inventoryIdByKey.get('ingredient')), '0.00');
    assert.equal(await orderCount(), beforeOrders + 1);
});

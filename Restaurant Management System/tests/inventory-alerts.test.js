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

async function createInventoryFixture(items) {
    const fixture = {
        token: randomUUID().replaceAll('-', ''),
        inventoryIds: [],
        inventoryIdsByKey: new Map()
    };
    currentFixture = fixture;

    const client = await connectToVerifiedTestDatabase();
    let transactionStarted = false;
    try {
        await client.query('BEGIN');
        transactionStarted = true;

        for (const item of items) {
            const result = await client.query(
                `INSERT INTO inventory (item_name, quantity, unit, low_stock_threshold)
                 VALUES ($1, $2::NUMERIC, $3, $4::NUMERIC)
                 RETURNING id`,
                [
                    `Stock Alert ${item.name} ${fixture.token}`,
                    item.quantity,
                    item.unit || 'g',
                    item.threshold
                ]
            );
            fixture.inventoryIds.push(result.rows[0].id);
            fixture.inventoryIdsByKey.set(item.key, result.rows[0].id);
        }

        await client.query('COMMIT');
        transactionStarted = false;
    } catch (err) {
        if (transactionStarted) await client.query('ROLLBACK');
        throw err;
    } finally {
        client.release();
    }

    return fixture;
}

async function cleanupFixture() {
    const fixture = currentFixture;
    currentFixture = null;
    if (!fixture) return;

    const client = await connectToVerifiedTestDatabase();
    let transactionStarted = false;
    try {
        await client.query('BEGIN');
        transactionStarted = true;
        await client.query(
            'DELETE FROM inventory WHERE id = ANY($1::INTEGER[])',
            [fixture.inventoryIds]
        );
        await client.query('COMMIT');
        transactionStarted = false;
    } catch (err) {
        if (transactionStarted) await client.query('ROLLBACK');
        throw err;
    } finally {
        client.release();
    }
}

async function getAlerts() {
    await assertTestDatabase();
    const response = await fetch(`${baseUrl}/inventory/alerts`);
    return { status: response.status, body: await response.json() };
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

afterEach(cleanupFixture);

test('excludes inventory above its threshold', async () => {
    const fixture = await createInventoryFixture([
        { key: 'above', name: 'Above Threshold', quantity: '5.01', threshold: '5.00' }
    ]);

    const result = await getAlerts();
    assert.equal(result.status, 200);
    assert.equal(result.body.alerts.some(
        (alert) => alert.inventory_id === fixture.inventoryIdsByKey.get('above')
    ), false);
    assert.equal(result.body.count, result.body.alerts.length);
});

test('includes inventory exactly at its threshold with zero shortage', async () => {
    const fixture = await createInventoryFixture([
        { key: 'equal', name: 'At Threshold', quantity: '5.00', threshold: '5.00' }
    ]);

    const result = await getAlerts();
    const alert = result.body.alerts.find(
        (item) => item.inventory_id === fixture.inventoryIdsByKey.get('equal')
    );
    assert.equal(result.status, 200);
    assert.ok(alert);
    assert.equal(alert.shortage_quantity, '0.00');
});

test('includes inventory below its threshold with the correct shortage', async () => {
    const fixture = await createInventoryFixture([
        { key: 'below', name: 'Below Threshold', quantity: '2.50', threshold: '5.00' }
    ]);

    const result = await getAlerts();
    const alert = result.body.alerts.find(
        (item) => item.inventory_id === fixture.inventoryIdsByKey.get('below')
    );
    assert.equal(result.status, 200);
    assert.ok(alert);
    assert.equal(alert.shortage_quantity, '2.50');
});

test('excludes inventory with a NULL threshold', async () => {
    const fixture = await createInventoryFixture([
        { key: 'no-threshold', name: 'No Threshold', quantity: '0.00', threshold: null }
    ]);

    const result = await getAlerts();
    assert.equal(result.status, 200);
    assert.equal(result.body.alerts.some(
        (alert) => alert.inventory_id === fixture.inventoryIdsByKey.get('no-threshold')
    ), false);
});

test('returns zero alerts when no existing alert matches', async (t) => {
    const baseline = await getAlerts();
    assert.equal(baseline.status, 200);
    if (baseline.body.count > 0) {
        t.skip('Test database already contains unrelated low-stock inventory');
        return;
    }

    await createInventoryFixture([
        { key: 'above', name: 'Empty Result Above', quantity: '10.01', threshold: '10.00' },
        { key: 'no-threshold', name: 'Empty Result No Threshold', quantity: '0.00', threshold: null }
    ]);

    const result = await getAlerts();
    assert.equal(result.status, 200);
    assert.deepEqual(result.body, { count: 0, alerts: [] });
});

test('uses PostgreSQL NUMERIC subtraction for decimal shortages', async () => {
    const fixture = await createInventoryFixture([
        { key: 'decimal', name: 'Decimal Precision', quantity: '0.10', threshold: '0.30' }
    ]);

    const result = await getAlerts();
    const alert = result.body.alerts.find(
        (item) => item.inventory_id === fixture.inventoryIdsByKey.get('decimal')
    );
    assert.equal(result.status, 200);
    assert.ok(alert);
    assert.equal(alert.shortage_quantity, '0.20');
});

test('returns the documented alert fields and decimal values as strings', async () => {
    const fixture = await createInventoryFixture([
        {
            key: 'shape',
            name: 'Response Shape',
            quantity: '1.25',
            threshold: '2.50',
            unit: 'kg'
        }
    ]);

    const result = await getAlerts();
    const alert = result.body.alerts.find(
        (item) => item.inventory_id === fixture.inventoryIdsByKey.get('shape')
    );
    assert.equal(result.status, 200);
    assert.ok(alert);
    assert.deepEqual(Object.keys(alert).sort(), [
        'current_quantity',
        'inventory_id',
        'item_name',
        'low_stock_threshold',
        'shortage_quantity',
        'unit'
    ]);
    assert.equal(typeof alert.current_quantity, 'string');
    assert.equal(typeof alert.low_stock_threshold, 'string');
    assert.equal(typeof alert.shortage_quantity, 'string');
    assert.equal(alert.current_quantity, '1.25');
    assert.equal(alert.low_stock_threshold, '2.50');
    assert.equal(alert.shortage_quantity, '1.25');
});

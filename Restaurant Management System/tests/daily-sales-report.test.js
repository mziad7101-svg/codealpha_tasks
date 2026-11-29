process.env.NODE_ENV = 'test';

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { after, afterEach, before, test } = require('node:test');
const { once } = require('node:events');

const pool = require('../db');
const app = require('../index');

const TEST_DATABASE = 'restaurant_management_test';
const REPORT_TIMEZONE = 'Africa/Cairo';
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

async function dateHasOrders(date) {
    const client = await connectToVerifiedTestDatabase();
    try {
        const result = await client.query(
            `SELECT EXISTS (
                SELECT 1
                FROM orders o
                WHERE o.created_at >= (($1::DATE::TIMESTAMP AT TIME ZONE 'Africa/Cairo') AT TIME ZONE 'Africa/Cairo')
                  AND o.created_at < (((($1::DATE + 1)::TIMESTAMP) AT TIME ZONE 'Africa/Cairo') AT TIME ZONE 'Africa/Cairo')
             ) AS has_orders`,
            [date]
        );
        return result.rows[0].has_orders;
    } finally {
        client.release();
    }
}

async function unusedReportDate() {
    const start = Date.UTC(2090, 0, 1);
    for (let dayOffset = 0; dayOffset < 1000; dayOffset++) {
        const date = new Date(start + dayOffset * 24 * 60 * 60 * 1000)
            .toISOString()
            .slice(0, 10);
        if (!await dateHasOrders(date)) return date;
    }
    throw new Error('Could not find an unused test date');
}

async function createFixture({ date, menus = [], orders = [] }) {
    const fixture = {
        token: randomUUID().replaceAll('-', ''),
        menuIds: [],
        orderIds: [],
        menuIdsByKey: new Map()
    };
    currentFixture = fixture;

    const client = await connectToVerifiedTestDatabase();
    let transactionStarted = false;
    try {
        await client.query('BEGIN');
        transactionStarted = true;

        for (const menu of menus) {
            const result = await client.query(
                `INSERT INTO menu_items (name, price, category, is_available)
                 VALUES ($1, 5.00, 'Report Test', TRUE)
                 RETURNING id`,
                [`${menu.name} ${fixture.token}`]
            );
            fixture.menuIds.push(result.rows[0].id);
            fixture.menuIdsByKey.set(menu.key, result.rows[0].id);
        }

        for (const order of orders) {
            const createdAt = order.createdAt || `${date} 12:00:00`;
            const result = await client.query(
                `INSERT INTO orders (order_type, status, total_price, created_at)
                 VALUES ('takeaway', $1, $2::NUMERIC, $3::TIMESTAMP)
                 RETURNING id`,
                [order.status, order.totalPrice, createdAt]
            );
            const orderId = result.rows[0].id;
            fixture.orderIds.push(orderId);

            for (const item of order.items || []) {
                await client.query(
                    `INSERT INTO order_items
                        (order_id, menu_item_id, quantity, unit_price, subtotal)
                     VALUES ($1, $2, $3, $4::NUMERIC, $5::NUMERIC)`,
                    [
                        orderId,
                        fixture.menuIdsByKey.get(item.menu),
                        item.quantity,
                        item.unitPrice,
                        item.subtotal
                    ]
                );
            }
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
        await client.query('DELETE FROM orders WHERE id = ANY($1::INTEGER[])', [fixture.orderIds]);
        await client.query('DELETE FROM menu_items WHERE id = ANY($1::INTEGER[])', [fixture.menuIds]);
        await client.query('COMMIT');
        transactionStarted = false;
    } catch (err) {
        if (transactionStarted) await client.query('ROLLBACK');
        throw err;
    } finally {
        client.release();
    }
}

async function getReport(date) {
    await assertTestDatabase();
    const response = await fetch(`${baseUrl}/reports/daily-sales${date === undefined ? '' : `?date=${encodeURIComponent(date)}`}`);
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

test('uses Africa/Cairo as the PostgreSQL session timezone', async () => {
    const client = await connectToVerifiedTestDatabase();
    try {
        const result = await client.query("SELECT current_setting('TimeZone') AS timezone");
        assert.equal(result.rows[0].timezone, REPORT_TIMEZONE);
    } finally {
        client.release();
    }
});

test('rejects a missing date', async () => {
    const result = await getReport();
    assert.equal(result.status, 400);
});

test('rejects an invalid date format', async () => {
    const result = await getReport('2026/11/28');
    assert.equal(result.status, 400);
});

test('rejects an impossible calendar date', async () => {
    const result = await getReport('2026-02-30');
    assert.equal(result.status, 400);
});

test('returns zero metrics and an empty breakdown when there are no completed orders', async () => {
    const date = await unusedReportDate();
    await createFixture({
        date,
        orders: [
            { status: 'pending', totalPrice: '25.00' },
            { status: 'cancelled', totalPrice: '50.00' },
            { status: null, totalPrice: '75.00' }
        ]
    });

    const result = await getReport(date);
    assert.equal(result.status, 200);
    assert.deepEqual(result.body.summary, {
        total_sales: '0.00',
        order_count: 0,
        average_order_value: null,
        items_sold: 0,
        orders_missing_total: 0
    });
    assert.deepEqual(result.body.by_menu_item, []);
});

test('includes completed orders and excludes pending, cancelled, and NULL status orders', async () => {
    const date = await unusedReportDate();
    await createFixture({
        date,
        menus: [{ key: 'item', name: 'Status Filter Item' }],
        orders: [
            { status: 'completed', totalPrice: '12.00', items: [{ menu: 'item', quantity: 2, unitPrice: '6.00', subtotal: '12.00' }] },
            { status: 'pending', totalPrice: '100.00', items: [{ menu: 'item', quantity: 10, unitPrice: '10.00', subtotal: '100.00' }] },
            { status: 'cancelled', totalPrice: '200.00', items: [{ menu: 'item', quantity: 20, unitPrice: '10.00', subtotal: '200.00' }] },
            { status: null, totalPrice: '300.00', items: [{ menu: 'item', quantity: 30, unitPrice: '10.00', subtotal: '300.00' }] }
        ]
    });

    const result = await getReport(date);
    assert.equal(result.status, 200);
    assert.equal(result.body.summary.total_sales, '12.00');
    assert.equal(result.body.summary.order_count, 1);
    assert.equal(result.body.summary.average_order_value, '12.00');
    assert.equal(result.body.summary.items_sold, 2);
    assert.equal(result.body.by_menu_item.length, 1);
    assert.equal(result.body.by_menu_item[0].quantity_sold, 2);
    assert.equal(result.body.by_menu_item[0].sales, '12.00');
});

test('calculates total sales, average order value, items sold, and menu subtotals', async () => {
    const date = await unusedReportDate();
    await createFixture({
        date,
        menus: [
            { key: 'burger', name: 'Report Burger' },
            { key: 'tea', name: 'Report Tea' }
        ],
        orders: [
            {
                status: 'completed',
                totalPrice: '15.00',
                items: [
                    { menu: 'burger', quantity: 2, unitPrice: '5.00', subtotal: '10.00' },
                    { menu: 'tea', quantity: 1, unitPrice: '5.00', subtotal: '5.00' }
                ]
            },
            {
                status: 'completed',
                totalPrice: '9.00',
                items: [{ menu: 'burger', quantity: 3, unitPrice: '3.00', subtotal: '9.00' }]
            },
            { status: 'completed', totalPrice: null }
        ]
    });

    const result = await getReport(date);
    assert.equal(result.status, 200);
    assert.equal(result.body.summary.total_sales, '24.00');
    assert.equal(result.body.summary.order_count, 3);
    assert.equal(result.body.summary.average_order_value, '12.00');
    assert.equal(result.body.summary.orders_missing_total, 1);
    assert.equal(result.body.summary.items_sold, 6);
    assert.deepEqual(result.body.by_menu_item.map(({ name, quantity_sold, sales }) => ({
        name: name.startsWith('Report Burger ') ? 'burger' : 'tea',
        quantity_sold,
        sales
    })), [
        { name: 'burger', quantity_sold: 5, sales: '19.00' },
        { name: 'tea', quantity_sold: 1, sales: '5.00' }
    ]);
});

test('uses an inclusive start and exclusive next-day boundary', async () => {
    const date = await unusedReportDate();
    const nextDate = new Date(`${date}T00:00:00Z`);
    nextDate.setUTCDate(nextDate.getUTCDate() + 1);
    const nextDay = nextDate.toISOString().slice(0, 10);

    await createFixture({
        date,
        orders: [
            { status: 'completed', totalPrice: '1.00', createdAt: `${date} 00:00:00` },
            { status: 'completed', totalPrice: '2.00', createdAt: `${date} 23:59:59.999999` },
            { status: 'completed', totalPrice: '100.00', createdAt: `${nextDay} 00:00:00` }
        ]
    });

    const result = await getReport(date);
    assert.equal(result.status, 200);
    assert.equal(result.body.summary.order_count, 2);
    assert.equal(result.body.summary.total_sales, '3.00');
});

test('uses the requested Africa/Cairo calendar date rather than the UTC date', async () => {
    const utcInstant = new Date('2092-06-15T22:30:00Z');
    const cairoParts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
        timeZone: REPORT_TIMEZONE,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23'
    }).formatToParts(utcInstant).map(({ type, value }) => [type, value]));
    const cairoDate = `${cairoParts.year}-${cairoParts.month}-${cairoParts.day}`;
    const utcDate = utcInstant.toISOString().slice(0, 10);
    assert.notEqual(cairoDate, utcDate);
    assert.equal(await dateHasOrders(cairoDate), false);

    await createFixture({
        date: cairoDate,
        menus: [{ key: 'item', name: 'Cairo Boundary Item' }],
        orders: [{
            status: 'completed',
            totalPrice: '8.00',
            createdAt: `${cairoDate} ${cairoParts.hour}:${cairoParts.minute}:${cairoParts.second}`,
            items: [{ menu: 'item', quantity: 1, unitPrice: '8.00', subtotal: '8.00' }]
        }]
    });

    const result = await getReport(cairoDate);
    assert.equal(result.status, 200);
    assert.equal(result.body.date, cairoDate);
    assert.equal(result.body.timezone, REPORT_TIMEZONE);
    assert.equal(result.body.summary.total_sales, '8.00');
});

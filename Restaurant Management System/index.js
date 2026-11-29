const express = require('express');
const pool = require('./db');

const app = express();

app.use(express.json());
// Validate inventory input
function parseNonNegativeNumber(value) {
    if (typeof value !== 'number' && typeof value !== 'string') {
        return null;
    }

    if (typeof value === 'string' && !value.trim()) {
        return null;
    }

    const number = Number(value);

    if (!Number.isFinite(number) || number < 0 || number > 99999999.99) {
        return null;
    }

    return number;
}
function validateInventoryInput(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
        return {
            error: 'Request body must be a JSON object'
        };
    }

    const {
        item_name,
        quantity,
        unit,
        low_stock_threshold
    } = data;

    const parsedQuantity = parseNonNegativeNumber(quantity);
    const parsedThreshold = parseNonNegativeNumber(
        low_stock_threshold === undefined ? 10 : low_stock_threshold
    );

    if (
        typeof item_name !== 'string' || !item_name.trim() ||
        typeof unit !== 'string' || !unit.trim()
    ) {
        return {
            error: 'Item name and unit are required'
        };
    }

    if (Array.from(item_name).length > 100 || Array.from(unit).length > 30) {
        return {
            error: 'Item name must be at most 100 characters and unit at most 30 characters'
        };
    }

    if (parsedQuantity === null || parsedThreshold === null) {
        return {
            error: 'Quantity and low stock threshold must be non-negative numbers within DECIMAL(10,2) range'
        };
    }

    return {
        item_name,
        quantity: parsedQuantity,
        unit,
        low_stock_threshold: parsedThreshold
    };
}

function parseInventoryId(value) {
    if (!/^\d+$/.test(value)) {
        return null;
    }

    const id = Number(value);
    if (!Number.isSafeInteger(id) || id <= 0 || id > 2147483647) {
        return null;
    }

    return id;
}

function validateReservationInput(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
        return { error: 'Request body must be a JSON object' };
    }

    const {
        customer_name,
        customer_phone,
        reservation_date,
        number_of_guests,
        table_id
    } = data;

    if (
        typeof customer_name !== 'string' || !customer_name.trim() ||
        typeof customer_phone !== 'string' || !customer_phone.trim() ||
        reservation_date === undefined ||
        number_of_guests === undefined ||
        table_id === undefined
    ) {
        return { error: 'All reservation fields are required' };
    }

    if (customer_name.trim().length > 100 || customer_phone.trim().length > 20) {
        return { error: 'Customer name must be at most 100 characters and phone at most 20 characters' };
    }

    const guestCount = Number(number_of_guests);
    if (!Number.isInteger(guestCount) || guestCount <= 0 || guestCount > 2147483647) {
        return { error: 'Number of guests must be a positive integer' };
    }

    const tableId = Number(table_id);
    if (!Number.isInteger(tableId) || tableId <= 0 || tableId > 2147483647) {
        return { error: 'Table ID must be a positive integer' };
    }

    const reservationTime = typeof reservation_date === 'string'
        ? new Date(reservation_date)
        : new Date(NaN);
    if (isNaN(reservationTime.getTime()) || reservationTime <= new Date()) {
        return { error: 'Reservation date must be a valid future date' };
    }

    return {
        value: {
            customer_name: customer_name.trim(),
            customer_phone: customer_phone.trim(),
            reservation_date,
            number_of_guests: guestCount,
            table_id: tableId
        }
    };
}

function isValidMenuId(value) {
    const text = String(value);
    const id = Number(text);

    return /^\d+$/.test(text) &&
        Number.isSafeInteger(id) &&
        id > 0 &&
        id <= 2147483647;
}

function parseMenuPrice(value) {
    if (typeof value !== 'number' && typeof value !== 'string') {
        return null;
    }

    if (typeof value === 'string' && !value.trim()) {
        return null;
    }

    const price = Number(value);
    if (!Number.isFinite(price) || price < 0 || price > 99999999.99) {
        return null;
    }

    return price;
}

function isValidTableId(value) {
    const id = Number(value);

    return /^\d+$/.test(value) &&
        Number.isSafeInteger(id) &&
        id > 0 &&
        id <= 2147483647;
}

function parsePositiveTableInteger(value) {
    if (typeof value !== 'number' && typeof value !== 'string') {
        return null;
    }

    if (typeof value === 'string' && !value.trim()) {
        return null;
    }

    const parsedValue = Number(value);
    if (!Number.isSafeInteger(parsedValue) || parsedValue <= 0 || parsedValue > 2147483647) {
        return null;
    }

    return parsedValue;
}
// ==================== HOME ====================

app.get('/', (req, res) => {
    res.send('Restaurant Management System API is running');
});

// ==================== MENU ====================

// GET ALL MENU ITEMS
app.get('/menu', async (req, res) => {
    try {
        const result = await pool.query(
            'SELECT * FROM menu_items ORDER BY id'
        );

        res.status(200).json(result.rows);
    } catch (err) {
        console.error(err.message);
        res.status(500).json({ message: 'Server error' });
    }
});

// GET MENU ITEM BY ID
app.get('/menu/:id', async (req, res) => {
    try {
        const { id } = req.params;

        if (!isValidMenuId(id)) {
            return res.status(400).json({
                message: 'Menu item ID must be a positive integer'
            });
        }

        const result = await pool.query(
            'SELECT * FROM menu_items WHERE id = $1',
            [Number(id)]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                message: 'Menu item not found'
            });
        }

        res.status(200).json(result.rows[0]);
    } catch (err) {
        console.error(err.message);
        res.status(500).json({ message: 'Server error' });
    }
});

// ADD MENU ITEM
app.post('/menu', async (req, res) => {
    try {
        if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
            return res.status(400).json({
                message: 'Request body must be a JSON object'
            });
        }

        const { name, description, price, category, is_available } = req.body;

        if (!name || price === undefined || !category) {
            return res.status(400).json({
                message: 'Name, price and category are required'
            });
        }

        if (typeof name !== 'string' || !name.trim() ||
            typeof category !== 'string' || !category.trim()) {
            return res.status(400).json({
                message: 'Name and category must be non-empty strings'
            });
        }

        if (name.length > 100 || category.length > 50) {
            return res.status(400).json({
                message: 'Name must be at most 100 characters and category at most 50 characters'
            });
        }

        if (is_available !== undefined && typeof is_available !== 'boolean') {
            return res.status(400).json({
                message: 'is_available must be a boolean'
            });
        }

        const parsedPrice = parseMenuPrice(price);
        if (parsedPrice === null) {
            return res.status(400).json({
                message: 'Price must be a valid non-negative number no greater than 99999999.99'
            });
        }

        const result = await pool.query(
            `INSERT INTO menu_items (name, description, price, category, is_available)
             VALUES ($1, $2, $3, $4, $5)
             RETURNING *`,
            [name, description || null, parsedPrice, category, is_available === undefined ? true : is_available]
        );

        res.status(201).json(result.rows[0]);
    } catch (err) {
        console.error(err.message);
        res.status(500).json({ message: 'Server error' });
    }
});

// UPDATE MENU ITEM
app.put('/menu/:id', async (req, res) => {
    try {
        const { id } = req.params;

        if (!isValidMenuId(id)) {
            return res.status(400).json({
                message: 'Menu item ID must be a positive integer'
            });
        }

        if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
            return res.status(400).json({
                message: 'Request body must be a JSON object'
            });
        }

        const { name, description, price, category, is_available } = req.body;

        if (!name || price === undefined || !category) {
            return res.status(400).json({
                message: 'Name, price and category are required'
            });
        }

        if (typeof name !== 'string' || !name.trim() ||
            typeof category !== 'string' || !category.trim()) {
            return res.status(400).json({
                message: 'Name and category must be non-empty strings'
            });
        }

        if (name.length > 100 || category.length > 50) {
            return res.status(400).json({
                message: 'Name must be at most 100 characters and category at most 50 characters'
            });
        }

        const parsedPrice = parseMenuPrice(price);
        if (parsedPrice === null) {
            return res.status(400).json({
                message: 'Price must be a valid non-negative number no greater than 99999999.99'
            });
        }

        if (is_available !== undefined && typeof is_available !== 'boolean') {
            return res.status(400).json({
                message: 'is_available must be a boolean'
            });
        }

        const result = await pool.query(
            `UPDATE menu_items
             SET name = $1,
                 description = $2,
                 price = $3,
                 category = $4,
                 is_available = $5
             WHERE id = $6
             RETURNING *`,
            [
                name,
                description || null,
                parsedPrice,
                category,
                is_available === undefined ? true : is_available,
                Number(id)
            ]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                message: 'Menu item not found'
            });
        }

        res.status(200).json(result.rows[0]);
    } catch (err) {
        console.error(err.message);
        res.status(500).json({ message: 'Server error' });
    }
});

// DELETE MENU ITEM
app.delete('/menu/:id', async (req, res) => {
    try {
        const { id } = req.params;

        if (!isValidMenuId(id)) {
            return res.status(400).json({
                message: 'Menu item ID must be a positive integer'
            });
        }

        const result = await pool.query(
            'DELETE FROM menu_items WHERE id = $1 RETURNING *',
            [Number(id)]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                message: 'Menu item not found'
            });
        }

        res.status(200).json({
            message: 'Menu item deleted successfully'
        });
    } catch (err) {
        console.error(err.message);

        if (err.code === '23503') {
            return res.status(409).json({
                message: 'Cannot delete this menu item because it is used in orders'
            });
        }

        res.status(500).json({ message: 'Server error' });
    }
});

// ==================== TABLES ====================

// GET ALL TABLES
app.get('/tables', async (req, res) => {
    try {
        const result = await pool.query(
            'SELECT * FROM restaurant_tables ORDER BY table_number'
        );

        res.status(200).json(result.rows);
    } catch (err) {
        console.error(err.message);
        res.status(500).json({ message: 'Server error' });
    }
});

// GET TABLE BY ID
app.get('/tables/:id', async (req, res) => {
    try {
        const { id } = req.params;

        if (!isValidTableId(id)) {
            return res.status(400).json({
                message: 'Table ID must be a positive integer'
            });
        }

        const result = await pool.query(
            'SELECT * FROM restaurant_tables WHERE id = $1',
            [Number(id)]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                message: 'Table not found'
            });
        }

        res.status(200).json(result.rows[0]);
    } catch (err) {
        console.error(err.message);
        res.status(500).json({ message: 'Server error' });
    }
});

// ADD TABLE
app.post('/tables', async (req, res) => {
    try {
        if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
            return res.status(400).json({
                message: 'Request body must be a JSON object'
            });
        }

        const { table_number, capacity, is_available } = req.body;

        if (table_number === undefined || capacity === undefined) {
            return res.status(400).json({
                message: 'Table number and capacity are required'
            });
        }

        const parsedTableNumber = parsePositiveTableInteger(table_number);
        const parsedCapacity = parsePositiveTableInteger(capacity);
        if (parsedTableNumber === null || parsedCapacity === null) {
            return res.status(400).json({
                message: 'Table number and capacity must be positive integers within PostgreSQL INTEGER range'
            });
        }

        if (is_available !== undefined && typeof is_available !== 'boolean') {
            return res.status(400).json({
                message: 'is_available must be a boolean'
            });
        }

        const result = await pool.query(
            `INSERT INTO restaurant_tables (table_number, capacity, is_available)
             VALUES ($1, $2, $3)
             RETURNING *`,
            [parsedTableNumber, parsedCapacity, is_available === undefined ? true : is_available]
        );

        res.status(201).json(result.rows[0]);
    } catch (err) {
        console.error(err.message);

        if (err.code === '23505') {
            return res.status(409).json({
                message: 'Table number already exists'
            });
        }

        res.status(500).json({ message: 'Server error' });
    }
});

// UPDATE TABLE
app.put('/tables/:id', async (req, res) => {
    try {
        const { id } = req.params;

        if (!isValidTableId(id)) {
            return res.status(400).json({
                message: 'Table ID must be a positive integer'
            });
        }

        if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
            return res.status(400).json({
                message: 'Request body must be a JSON object'
            });
        }

        const { table_number, capacity, is_available } = req.body;

        if (table_number === undefined || capacity === undefined) {
            return res.status(400).json({
                message: 'Table number and capacity are required'
            });
        }

        const parsedTableNumber = parsePositiveTableInteger(table_number);
        const parsedCapacity = parsePositiveTableInteger(capacity);
        if (parsedTableNumber === null || parsedCapacity === null) {
            return res.status(400).json({
                message: 'Table number and capacity must be positive integers within PostgreSQL INTEGER range'
            });
        }

        if (is_available !== undefined && typeof is_available !== 'boolean') {
            return res.status(400).json({
                message: 'is_available must be a boolean'
            });
        }

        const existingTableResult = await pool.query(
            'SELECT id FROM restaurant_tables WHERE id = $1',
            [Number(id)]
        );

        if (existingTableResult.rows.length === 0) {
            return res.status(404).json({
                message: 'Table not found'
            });
        }

        const duplicateTableResult = await pool.query(
            `SELECT id
             FROM restaurant_tables
             WHERE table_number = $1 AND id <> $2`,
            [parsedTableNumber, Number(id)]
        );

        if (duplicateTableResult.rows.length > 0) {
            return res.status(409).json({
                message: 'Table number already exists'
            });
        }

        const result = await pool.query(
            `UPDATE restaurant_tables
             SET table_number = $1,
                 capacity = $2,
                 is_available = $3
             WHERE id = $4
             RETURNING *`,
            [
                parsedTableNumber,
                parsedCapacity,
                is_available === undefined ? true : is_available,
                Number(id)
            ]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                message: 'Table not found'
            });
        }

        res.status(200).json(result.rows[0]);
    } catch (err) {
        console.error(err.message);

        if (err.code === '23505') {
            return res.status(409).json({
                message: 'Table number already exists'
            });
        }

        res.status(500).json({ message: 'Server error' });
    }
});

// DELETE TABLE
app.delete('/tables/:id', async (req, res) => {
    try {
        const { id } = req.params;

        if (!isValidTableId(id)) {
            return res.status(400).json({
                message: 'Table ID must be a positive integer'
            });
        }

        const result = await pool.query(
            'DELETE FROM restaurant_tables WHERE id = $1 RETURNING *',
            [Number(id)]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                message: 'Table not found'
            });
        }

        res.status(200).json({
            message: 'Table deleted successfully'
        });
    } catch (err) {
        console.error(err.message);

        if (err.code === '23503') {
            return res.status(409).json({
                message: 'Cannot delete this table because it has reservations or orders'
            });
        }

        res.status(500).json({ message: 'Server error' });
    }
});

// ==================== RESERVATIONS ====================

// GET ALL RESERVATIONS
app.get('/reservations', async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT r.*, t.table_number
             FROM reservations r
             LEFT JOIN restaurant_tables t ON r.table_id = t.id
             ORDER BY r.reservation_date`
        );

        res.status(200).json(result.rows);
    } catch (err) {
        console.error(err.message);
        res.status(500).json({ message: 'Server error' });
    }
});

// GET RESERVATION BY ID
app.get('/reservations/:id', async (req, res) => {
    try {
        const { id } = req.params;

        const result = await pool.query(
            `SELECT r.*, t.table_number
             FROM reservations r
             LEFT JOIN restaurant_tables t ON r.table_id = t.id
             WHERE r.id = $1`,
            [id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                message: 'Reservation not found'
            });
        }

        res.status(200).json(result.rows[0]);
    } catch (err) {
        console.error(err.message);
        res.status(500).json({ message: 'Server error' });
    }
});

// CREATE RESERVATION
app.post('/reservations', async (req, res) => {
    const validation = validateReservationInput(req.body);
    if (validation.error) {
        return res.status(400).json({ message: validation.error });
    }

    const {
        customer_name,
        customer_phone,
        reservation_date,
        number_of_guests,
        table_id
    } = validation.value;

    let client;
    let transactionStarted = false;

    try {
        client = await pool.connect();

        // Start transaction
        await client.query('BEGIN');
        transactionStarted = true;

        // Lock the table row
        const tableResult = await client.query(
            `SELECT *
             FROM restaurant_tables
             WHERE id = $1
             FOR UPDATE`,
            [table_id]
        );

        // Check if table exists
        if (tableResult.rows.length === 0) {
            await client.query('ROLLBACK');
            transactionStarted = false;

            return res.status(404).json({
                message: 'Table not found'
            });
        }

        const table = tableResult.rows[0];

        // Check table availability
        if (!table.is_available) {
            await client.query('ROLLBACK');
            transactionStarted = false;

            return res.status(400).json({
                message: 'Table is not available'
            });
        }

        // Check table capacity
        if (Number(number_of_guests) > table.capacity) {
            await client.query('ROLLBACK');
            transactionStarted = false;

            return res.status(400).json({
                message: 'Number of guests exceeds table capacity'
            });
        }

        // Check reservation conflict
        const conflict = await client.query(
            `SELECT id
             FROM reservations
             WHERE table_id = $1
             AND status = 'confirmed'
             AND reservation_date < $2::timestamp + INTERVAL '2 hours'
             AND reservation_date > $2::timestamp - INTERVAL '2 hours'`,
            [table_id, reservation_date]
        );

        if (conflict.rows.length > 0) {
            await client.query('ROLLBACK');
            transactionStarted = false;

            return res.status(409).json({
                message: 'Table is already reserved around this time'
            });
        }

        // Create reservation
        const result = await client.query(
            `INSERT INTO reservations
                (customer_name, customer_phone, reservation_date,
                 number_of_guests, table_id)
             VALUES ($1, $2, $3, $4, $5)
             RETURNING *`,
            [
                customer_name,
                customer_phone,
                reservation_date,
                number_of_guests,
                table_id
            ]
        );

        // Commit transaction
        await client.query('COMMIT');
        transactionStarted = false;

        res.status(201).json(result.rows[0]);

    } catch (err) {
        if (transactionStarted) {
            await client.query('ROLLBACK');
        }

        console.error(err.message);

        res.status(500).json({
            message: 'Server error'
        });

    } finally {
        if (client) {
            client.release();
        }
    }
});

// UPDATE RESERVATION
app.put('/reservations/:id', async (req, res) => {
    const { id } = req.params;
    const reservationId = Number(id);
    if (!Number.isInteger(reservationId) || reservationId <= 0 || reservationId > 2147483647) {
        return res.status(400).json({ message: 'Reservation ID must be a positive integer' });
    }

    const validation = validateReservationInput(req.body);
    if (validation.error) {
        return res.status(400).json({ message: validation.error });
    }

    const {
        customer_name,
        customer_phone,
        reservation_date,
        number_of_guests,
        table_id
    } = validation.value;
    const { status } = req.body;

    let client;
    let transactionStarted = false;

    try {
        client = await pool.connect();

        // Start transaction
        await client.query('BEGIN');
        transactionStarted = true;

        // Lock the reservation row
        const reservationResult = await client.query(
            `SELECT *
             FROM reservations
             WHERE id = $1
             FOR UPDATE`,
            [id]
        );

        // Check if reservation exists
        if (reservationResult.rows.length === 0) {
            await client.query('ROLLBACK');
            transactionStarted = false;

            return res.status(404).json({
                message: 'Reservation not found'
            });
        }

        // Get current reservation
        const currentReservation = reservationResult.rows[0];

        // Preserve current status if status is not provided
        const updatedStatus = status === undefined
            ? currentReservation.status
            : status;

        // Validate status
        if (!['confirmed', 'cancelled'].includes(updatedStatus)) {
            await client.query('ROLLBACK');
            transactionStarted = false;

            return res.status(400).json({
                message: 'Status must be confirmed or cancelled'
            });
        }

        // Lock the table row
        const tableResult = await client.query(
            `SELECT *
             FROM restaurant_tables
             WHERE id = $1
             FOR UPDATE`,
            [table_id]
        );

        // Check if table exists
        if (tableResult.rows.length === 0) {
            await client.query('ROLLBACK');
            transactionStarted = false;

            return res.status(404).json({
                message: 'Table not found'
            });
        }

        if (updatedStatus === 'confirmed' && !tableResult.rows[0].is_available) {
            await client.query('ROLLBACK');
            transactionStarted = false;

            return res.status(400).json({
                message: 'Table is not available'
            });
        }

        // Check table capacity
        if (Number(number_of_guests) > tableResult.rows[0].capacity) {
            await client.query('ROLLBACK');
            transactionStarted = false;

            return res.status(400).json({
                message: 'Number of guests exceeds table capacity'
            });
        }

        // Check reservation conflict only if confirmed
        if (updatedStatus === 'confirmed') {
            const conflict = await client.query(
                `SELECT id
                 FROM reservations
                 WHERE table_id = $1
                 AND status = 'confirmed'
                 AND id <> $2
                 AND reservation_date < $3::timestamp + INTERVAL '2 hours'
                 AND reservation_date > $3::timestamp - INTERVAL '2 hours'`,
                [table_id, id, reservation_date]
            );

            if (conflict.rows.length > 0) {
                await client.query('ROLLBACK');
                transactionStarted = false;

                return res.status(409).json({
                    message: 'Table is already reserved around this time'
                });
            }
        }

        // Update reservation
        const result = await client.query(
            `UPDATE reservations
             SET customer_name = $1,
                 customer_phone = $2,
                 reservation_date = $3,
                 number_of_guests = $4,
                 table_id = $5,
                 status = $6
             WHERE id = $7
             RETURNING *`,
            [
                customer_name,
                customer_phone,
                reservation_date,
                number_of_guests,
                table_id,
                updatedStatus,
                id
            ]
        );

        // Check if reservation exists
        if (result.rows.length === 0) {
            await client.query('ROLLBACK');
            transactionStarted = false;

            return res.status(404).json({
                message: 'Reservation not found'
            });
        }

        // Commit transaction
        await client.query('COMMIT');
        transactionStarted = false;

        res.status(200).json(result.rows[0]);

    } catch (err) {
        if (transactionStarted) {
            await client.query('ROLLBACK');
        }

        console.error(err.message);

        res.status(500).json({
            message: 'Server error'
        });

    } finally {
        if (client) {
            client.release();
        }
    }
});

// CANCEL RESERVATION
app.delete('/reservations/:id', async (req, res) => {
    try {
        const { id } = req.params;

        const result = await pool.query(
            `UPDATE reservations
             SET status = 'cancelled'
             WHERE id = $1
             RETURNING *`,
            [id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                message: 'Reservation not found'
            });
        }

        res.status(200).json({
            message: 'Reservation cancelled successfully',
            reservation: result.rows[0]
        });
    } catch (err) {
        console.error(err.message);
        res.status(500).json({ message: 'Server error' });
    }
});

// ==================== ORDERS ====================

function parsePositiveOrderInteger(value) {
    if (typeof value !== 'number' && typeof value !== 'string') {
        return null;
    }

    if (typeof value === 'string' && !value.trim()) {
        return null;
    }

    const parsedValue = Number(value);
    if (!Number.isSafeInteger(parsedValue) || parsedValue <= 0 || parsedValue > 2147483647) {
        return null;
    }

    return parsedValue;
}

function parseOrderPathId(value) {
    if (!/^\d+$/.test(value)) {
        return null;
    }

    return parsePositiveOrderInteger(value);
}

const MAX_ORDER_PRICE_CENTS = 9999999999n;

function parseOrderPriceCents(value) {
    const match = typeof value === 'string'
        ? /^(\d+)\.(\d{2})$/.exec(value)
        : null;

    if (!match) {
        throw new Error('Menu item price is not a DECIMAL(10,2) value');
    }

    return BigInt(match[1]) * 100n + BigInt(match[2]);
}

function formatOrderPriceCents(cents) {
    return `${cents / 100n}.${(cents % 100n).toString().padStart(2, '0')}`;
}

function isValidDailySalesDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        return false;
    }

    const [year, month, day] = value.split('-').map(Number);
    if (year < 1 || month < 1 || month > 12) {
        return false;
    }

    const isLeapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const daysInMonth = [31, isLeapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

    return day >= 1 && day <= daysInMonth[month - 1];
}

// DAILY SALES REPORT
app.get('/reports/daily-sales', async (req, res) => {
    const { date } = req.query;

    if (date === undefined || date === '') {
        return res.status(400).json({
            message: 'date query parameter is required in YYYY-MM-DD format'
        });
    }

    if (!isValidDailySalesDate(date)) {
        return res.status(400).json({
            message: 'date must be a valid calendar date in YYYY-MM-DD format'
        });
    }

    // created_at is TIMESTAMP WITHOUT TIME ZONE and stores Cairo local wall time.
    const reportQuery = `
        WITH report_bounds AS (
            SELECT
                (($1::DATE::TIMESTAMP AT TIME ZONE 'Africa/Cairo') AT TIME ZONE 'Africa/Cairo') AS day_start,
                (((($1::DATE + 1)::TIMESTAMP) AT TIME ZONE 'Africa/Cairo') AT TIME ZONE 'Africa/Cairo') AS next_day_start
        ), completed_orders AS (
            SELECT o.id, o.total_price
            FROM orders o
            CROSS JOIN report_bounds bounds
            WHERE o.created_at >= bounds.day_start
              AND o.created_at < bounds.next_day_start
              AND o.status = 'completed'
        ), summary AS (
            SELECT COUNT(*)::INTEGER AS order_count,
                   COUNT(*) FILTER (WHERE total_price IS NULL)::INTEGER AS orders_missing_total,
                   COALESCE(ROUND(SUM(total_price), 2), 0.00)::TEXT AS total_sales,
                   CASE
                       WHEN COUNT(total_price) = 0 THEN NULL
                       ELSE ROUND(AVG(total_price), 2)::TEXT
                   END AS average_order_value,
                   COALESCE((
                       SELECT SUM(oi.quantity)
                       FROM order_items oi
                       JOIN completed_orders o ON o.id = oi.order_id
                   ), 0)::BIGINT AS items_sold
            FROM completed_orders
        ), menu_breakdown AS (
            SELECT oi.menu_item_id,
                   m.name,
                   SUM(oi.quantity)::BIGINT AS quantity_sold,
                   COALESCE(ROUND(SUM(oi.subtotal), 2), 0.00)::TEXT AS sales,
                   SUM(oi.subtotal) AS sales_sort
            FROM completed_orders o
            JOIN order_items oi ON oi.order_id = o.id
            JOIN menu_items m ON m.id = oi.menu_item_id
            GROUP BY oi.menu_item_id, m.name
        )`;

    try {
        const reportResult = await pool.query(
            `${reportQuery}
             SELECT summary.*,
                    COALESCE((
                        SELECT JSON_AGG(
                            JSON_BUILD_OBJECT(
                                'menu_item_id', menu_item_id,
                                'name', name,
                                'quantity_sold', quantity_sold,
                                'sales', sales
                            ) ORDER BY sales_sort DESC, menu_item_id
                        )
                        FROM menu_breakdown
                    ), '[]'::JSON) AS by_menu_item
             FROM summary`,
            [date]
        );

        const report = reportResult.rows[0];

        res.status(200).json({
            date,
            timezone: 'Africa/Cairo',
            summary: {
                total_sales: report.total_sales,
                order_count: report.order_count,
                average_order_value: report.average_order_value,
                items_sold: Number(report.items_sold),
                orders_missing_total: report.orders_missing_total
            },
            by_menu_item: report.by_menu_item.map((item) => ({
                menu_item_id: item.menu_item_id,
                name: item.name,
                quantity_sold: Number(item.quantity_sold),
                sales: item.sales
            }))
        });
    } catch (err) {
        console.error(err.message);
        res.status(500).json({ message: 'Server error' });
    }
});

// GET ALL ORDERS
app.get('/orders', async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT o.*, t.table_number
             FROM orders o
             LEFT JOIN restaurant_tables t ON o.table_id = t.id
             ORDER BY o.id DESC`
        );

        res.status(200).json(result.rows);
    } catch (err) {
        console.error(err.message);
        res.status(500).json({ message: 'Server error' });
    }
});

// GET ORDER BY ID WITH ITEMS
app.get('/orders/:id', async (req, res) => {
    try {
        const { id } = req.params;
        const orderId = parseOrderPathId(id);

        if (orderId === null) {
            return res.status(400).json({
                message: 'Order ID must be a positive integer'
            });
        }

        const orderResult = await pool.query(
            `SELECT o.*, t.table_number
             FROM orders o
             LEFT JOIN restaurant_tables t ON o.table_id = t.id
             WHERE o.id = $1`,
            [orderId]
        );

        if (orderResult.rows.length === 0) {
            return res.status(404).json({
                message: 'Order not found'
            });
        }

        const itemsResult = await pool.query(
            `SELECT oi.*, m.name AS menu_item_name
             FROM order_items oi
             JOIN menu_items m ON oi.menu_item_id = m.id
             WHERE oi.order_id = $1`,
            [orderId]
        );

        res.status(200).json({
            order: orderResult.rows[0],
            items: itemsResult.rows
        });
    } catch (err) {
        console.error(err.message);
        res.status(500).json({ message: 'Server error' });
    }
});

// CREATE ORDER
app.post('/orders', async (req, res) => {
    let client;
    let clientReleaseError;
    let transactionStarted = false;

    try {
        if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
            return res.status(400).json({
                message: 'Request body must be a JSON object'
            });
        }

        const { table_id, order_type, items } = req.body;

        if (!order_type || !Array.isArray(items) || items.length === 0) {
            return res.status(400).json({
                message: 'Order type and at least one item are required'
            });
        }

        if (!['dine-in', 'takeaway', 'delivery'].includes(order_type)) {
            return res.status(400).json({
                message: 'Order type must be dine-in, takeaway or delivery'
            });
        }

        const parsedTableId = table_id === undefined || table_id === null
            ? null
            : parsePositiveOrderInteger(table_id);

        if (table_id !== undefined && table_id !== null && parsedTableId === null) {
            return res.status(400).json({
                message: 'Table ID must be a positive integer within PostgreSQL INTEGER range'
            });
        }

        if (order_type === 'dine-in' && parsedTableId === null) {
            return res.status(400).json({
                message: 'Table ID is required for dine-in orders'
            });
        }

        const itemQuantities = new Map();

        for (const item of items) {
            if (!item || typeof item !== 'object' || Array.isArray(item)) {
                return res.status(400).json({
                    message: 'Each item must be a JSON object with menu_item_id and quantity'
                });
            }

            const menuItemId = parsePositiveOrderInteger(item.menu_item_id);
            const quantity = parsePositiveOrderInteger(item.quantity);

            if (menuItemId === null || quantity === null) {
                return res.status(400).json({
                    message: 'Each item must have a positive integer menu_item_id and quantity within PostgreSQL INTEGER range'
                });
            }

            const combinedQuantity = (itemQuantities.get(menuItemId) || 0) + quantity;
            if (combinedQuantity > 2147483647) {
                return res.status(400).json({
                    message: 'Combined quantity for a menu item exceeds PostgreSQL INTEGER range'
                });
            }

            itemQuantities.set(menuItemId, combinedQuantity);
        }

        client = await pool.connect();

        await client.query('BEGIN');
        transactionStarted = true;

        // Validate table if provided
        if (parsedTableId !== null) {
            const tableResult = await client.query(
                'SELECT * FROM restaurant_tables WHERE id = $1 FOR UPDATE',
                [parsedTableId]
            );

            if (tableResult.rows.length === 0) {
                await client.query('ROLLBACK');
                transactionStarted = false;

                return res.status(404).json({
                    message: 'Table not found'
                });
            }

            const table = tableResult.rows[0];

            // Check table availability for dine-in orders
            if (order_type === 'dine-in' && !table.is_available) {
                await client.query('ROLLBACK');
                transactionStarted = false;

                return res.status(400).json({
                    message: 'Table is not available'
                });
            }
        }

        let totalPriceCents = 0n;
        const processedItems = [];

        // Validate menu items and calculate total price
        for (const [menu_item_id, quantity] of itemQuantities) {
            const menuResult = await client.query(
                `SELECT * FROM menu_items
                 WHERE id = $1 AND is_available = TRUE`,
                [menu_item_id]
            );

            if (menuResult.rows.length === 0) {
                await client.query('ROLLBACK');
                transactionStarted = false;

                return res.status(404).json({
                    message: `Menu item ${menu_item_id} not found or unavailable`
                });
            }

            const menuItem = menuResult.rows[0];
            const unitPriceCents = parseOrderPriceCents(menuItem.price);
            const subtotalCents = unitPriceCents * BigInt(quantity);
            const updatedTotalPriceCents = totalPriceCents + subtotalCents;

            if (
                subtotalCents > MAX_ORDER_PRICE_CENTS ||
                updatedTotalPriceCents > MAX_ORDER_PRICE_CENTS
            ) {
                await client.query('ROLLBACK');
                transactionStarted = false;

                return res.status(400).json({
                    message: 'Order total exceeds the maximum supported amount'
                });
            }

            totalPriceCents = updatedTotalPriceCents;

            processedItems.push({
                menu_item_id: menuItem.id,
                quantity,
                unit_price: menuItem.price,
                subtotal: formatOrderPriceCents(subtotalCents),
                menu_item_name: menuItem.name
            });
        }

        // Require a configured recipe for every ordered menu item.
        const orderedMenuItemIds = [...itemQuantities.keys()];
        const orderedMenuQuantities = [...itemQuantities.values()];
        const recipeCoverageResult = await client.query(
            `SELECT requested.menu_item_id,
                    COUNT(recipe.inventory_id)::INTEGER AS ingredient_count
             FROM unnest($1::INTEGER[], $2::INTEGER[])
                  AS requested(menu_item_id, order_quantity)
             LEFT JOIN menu_item_ingredients recipe
                    ON recipe.menu_item_id = requested.menu_item_id
             GROUP BY requested.menu_item_id`,
            [orderedMenuItemIds, orderedMenuQuantities]
        );

        const menuItemWithoutRecipe = recipeCoverageResult.rows.find(
            (row) => Number(row.ingredient_count) === 0
        );

        if (menuItemWithoutRecipe) {
            await client.query('ROLLBACK');
            transactionStarted = false;

            return res.status(409).json({
                message: `Recipe is not configured for menu item ${menuItemWithoutRecipe.menu_item_id}`
            });
        }

        // PostgreSQL performs the recipe multiplication and shared-ingredient sum
        // using NUMERIC values; no JavaScript floating-point arithmetic is used.
        const ingredientRequirementsResult = await client.query(
            `WITH requested AS (
                SELECT *
                FROM unnest($1::INTEGER[], $2::INTEGER[])
                     AS items(menu_item_id, order_quantity)
             )
             SELECT recipe.inventory_id,
                    SUM(recipe.quantity_required * requested.order_quantity) AS required_quantity
             FROM requested
             JOIN menu_item_ingredients recipe
               ON recipe.menu_item_id = requested.menu_item_id
             GROUP BY recipe.inventory_id
             ORDER BY recipe.inventory_id`,
            [orderedMenuItemIds, orderedMenuQuantities]
        );

        const ingredientIds = ingredientRequirementsResult.rows.map(
            (row) => Number(row.inventory_id)
        );
        const requiredQuantities = ingredientRequirementsResult.rows.map(
            (row) => row.required_quantity
        );

        // Acquire all ingredient locks in deterministic inventory ID order.
        const lockedInventoryResult = await client.query(
            `SELECT id, item_name, quantity
             FROM inventory
             WHERE id = ANY($1::INTEGER[])
             ORDER BY id
             FOR UPDATE`,
            [ingredientIds]
        );

        if (lockedInventoryResult.rows.length !== ingredientIds.length) {
            await client.query('ROLLBACK');
            transactionStarted = false;

            return res.status(409).json({
                message: 'A recipe references an inventory item that no longer exists'
            });
        }

        // Compare every required amount to its locked stock before updating any row.
        const insufficientStockResult = await client.query(
            `SELECT inventory.id,
                    inventory.item_name,
                    inventory.quantity::TEXT AS available_quantity,
                    requirements.required_quantity::TEXT AS required_quantity
             FROM inventory
             JOIN unnest($1::INTEGER[], $2::NUMERIC[])
                  AS requirements(inventory_id, required_quantity)
               ON requirements.inventory_id = inventory.id
             WHERE inventory.quantity < requirements.required_quantity
             ORDER BY inventory.id`,
            [ingredientIds, requiredQuantities]
        );

        if (insufficientStockResult.rows.length > 0) {
            const insufficientIngredient = insufficientStockResult.rows[0];

            await client.query('ROLLBACK');
            transactionStarted = false;

            return res.status(409).json({
                message: `Insufficient inventory for ${insufficientIngredient.item_name}`,
                available_quantity: Number(insufficientIngredient.available_quantity),
                requested_quantity: Number(insufficientIngredient.required_quantity)
            });
        }

        // Deduct all aggregated ingredient quantities using PostgreSQL NUMERIC.
        const deductionResult = await client.query(
            `UPDATE inventory
             SET quantity = inventory.quantity - requirements.required_quantity,
                 updated_at = CURRENT_TIMESTAMP
             FROM unnest($1::INTEGER[], $2::NUMERIC[])
                  AS requirements(inventory_id, required_quantity)
             WHERE inventory.id = requirements.inventory_id
             RETURNING inventory.id`,
            [ingredientIds, requiredQuantities]
        );

        if (deductionResult.rows.length !== ingredientIds.length) {
            throw new Error('Could not deduct all required inventory ingredients');
        }

        // Create order
        const orderResult = await client.query(
            `INSERT INTO orders (table_id, order_type, total_price)
             VALUES ($1, $2, $3)
             RETURNING *`,
            [parsedTableId, order_type, formatOrderPriceCents(totalPriceCents)]
        );

        const order = orderResult.rows[0];

        // Create order items
        for (const item of processedItems) {
            await client.query(
                `INSERT INTO order_items
                    (order_id, menu_item_id, quantity, unit_price, subtotal)
                 VALUES ($1, $2, $3, $4, $5)`,
                [
                    order.id,
                    item.menu_item_id,
                    item.quantity,
                    item.unit_price,
                    item.subtotal
                ]
            );
        }

        await client.query('COMMIT');
        transactionStarted = false;

        res.status(201).json({
            order,
            items: processedItems
        });

    } catch (err) {
        if (transactionStarted) {
            try {
                await client.query('ROLLBACK');
                transactionStarted = false;
            } catch (rollbackError) {
                console.error('Order creation failed:', err.message);
                console.error('Order transaction rollback failed:', rollbackError.message);
                clientReleaseError = rollbackError;

                return res.status(500).json({
                    message: 'Server error'
                });
            }
        }

        console.error(err.message);

        if (err.code === '40P01') {
            return res.status(409).json({
                message: 'Order conflict. Please try again.'
            });
        }

        if (err.code === '23503' || err.code === '23505') {
            return res.status(409).json({
                message: 'Order conflicts with current database data. Please try again.'
            });
        }

        if (['22P02', '22003', '23502', '23514'].includes(err.code)) {
            return res.status(400).json({
                message: 'Order contains invalid values or exceeds supported limits'
            });
        }

        res.status(500).json({
            message: 'Server error'
        });
    } finally {
        if (client) {
            client.release(clientReleaseError);
        }
    }
});

// UPDATE ORDER STATUS
app.put('/orders/:id/status', async (req, res) => {
    try {
        const { id } = req.params;

        const orderId = parseOrderPathId(id);
        if (orderId === null) {
            return res.status(400).json({
                message: 'Order ID must be a positive integer'
            });
        }

        if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
            return res.status(400).json({
                message: 'Request body must be a JSON object'
            });
        }

        const { status } = req.body;

        const allowedStatuses = [
            'pending',
            'preparing',
            'ready',
            'completed',
            'cancelled'
        ];

        if (!allowedStatuses.includes(status)) {
            return res.status(400).json({
                message: 'Invalid order status'
            });
        }

        const result = await pool.query(
            `UPDATE orders
             SET status = $1
             WHERE id = $2
             RETURNING *`,
            [status, orderId]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                message: 'Order not found'
            });
        }

        res.status(200).json(result.rows[0]);
    } catch (err) {
        console.error(err.message);
        res.status(500).json({ message: 'Server error' });
    }
});

// ==================== INVENTORY ====================

// GET ALL INVENTORY
app.get('/inventory', async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT *,
             CASE
                 WHEN quantity <= low_stock_threshold THEN TRUE
                 ELSE FALSE
             END AS is_low_stock
             FROM inventory
             ORDER BY item_name`
        );

        res.status(200).json(result.rows);
    } catch (err) {
        console.error(err.message);
        res.status(500).json({ message: 'Server error' });
    }
});

// GET INVENTORY STOCK ALERTS
app.get('/inventory/alerts', async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT id AS inventory_id,
                    item_name,
                    quantity::TEXT AS current_quantity,
                    unit,
                    low_stock_threshold::TEXT AS low_stock_threshold,
                    GREATEST(low_stock_threshold - quantity, 0)::NUMERIC(10, 2)::TEXT
                        AS shortage_quantity
             FROM inventory
             WHERE low_stock_threshold IS NOT NULL
               AND quantity <= low_stock_threshold
             ORDER BY (low_stock_threshold - quantity) DESC, item_name ASC, id ASC`
        );

        res.status(200).json({
            count: result.rows.length,
            alerts: result.rows
        });
    } catch (err) {
        console.error(err.message);
        res.status(500).json({ message: 'Server error' });
    }
});

// GET INVENTORY ITEM BY ID
app.get('/inventory/:id', async (req, res) => {
    try {
        const { id } = req.params;
        const inventoryId = parseInventoryId(id);

        if (inventoryId === null) {
            return res.status(400).json({
                message: 'Inventory item ID must be a positive integer'
            });
        }

        const result = await pool.query(
            'SELECT * FROM inventory WHERE id = $1',
            [inventoryId]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                message: 'Inventory item not found'
            });
        }

        res.status(200).json(result.rows[0]);
    } catch (err) {
        console.error(err.message);
        res.status(500).json({ message: 'Server error' });
    }
});

// ADD INVENTORY ITEM
app.post('/inventory', async (req, res) => {
  try {
    const validatedData = validateInventoryInput(req.body);

    if (validatedData.error) {
        return res.status(400).json({
            message: validatedData.error
        });
    }

    const {
        item_name,
        quantity,
        unit,
        low_stock_threshold
    } = validatedData;

    const result = await pool.query(
        `INSERT INTO inventory
            (item_name, quantity, unit, low_stock_threshold)
         VALUES ($1, $2, $3, $4)
         RETURNING *`,
        [
            item_name,
            quantity,
            unit,
            low_stock_threshold
        ]
    );

    res.status(201).json(result.rows[0]);

} catch (err) {
    console.error(err.message);

    if (err.code === '23505') {
        return res.status(409).json({
            message: 'Inventory item already exists'
        });
    }

    res.status(500).json({ message: 'Server error' });
}
});

// UPDATE INVENTORY ITEM
app.put('/inventory/:id', async (req, res) => {
   try {
    const { id } = req.params;
    const inventoryId = parseInventoryId(id);

    if (inventoryId === null) {
        return res.status(400).json({
            message: 'Inventory item ID must be a positive integer'
        });
    }

    const validatedData = validateInventoryInput(req.body);

    if (validatedData.error) {
        return res.status(400).json({
            message: validatedData.error
        });
    }

    const {
        item_name,
        quantity,
        unit,
        low_stock_threshold
    } = validatedData;

    const result = await pool.query(
        `UPDATE inventory
         SET item_name = $1,
             quantity = $2,
             unit = $3,
             low_stock_threshold = $4,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $5
         RETURNING *`,
        [
            item_name,
            quantity,
            unit,
            low_stock_threshold,
            inventoryId
        ]
    );

    if (result.rows.length === 0) {
        return res.status(404).json({
            message: 'Inventory item not found'
        });
    }

    res.status(200).json(result.rows[0]);

} catch (err) {
    console.error(err.message);

    if (err.code === '23505') {
        return res.status(409).json({
            message: 'Inventory item already exists'
        });
    }

    res.status(500).json({ message: 'Server error' });
}
});

// DELETE INVENTORY ITEM
app.delete('/inventory/:id', async (req, res) => {
    try {
        const { id } = req.params;
        const inventoryId = parseInventoryId(id);

        if (inventoryId === null) {
            return res.status(400).json({
                message: 'Inventory item ID must be a positive integer'
            });
        }

        const result = await pool.query(
            'DELETE FROM inventory WHERE id = $1 RETURNING *',
            [inventoryId]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                message: 'Inventory item not found'
            });
        }

        res.status(200).json({
            message: 'Inventory item deleted successfully'
        });
    } catch (err) {
        console.error(err.message);
        res.status(500).json({ message: 'Server error' });
    }
});

// ==================== COMMON ERROR HANDLING ====================

app.use((req, res) => {
    res.status(404).json({
        message: 'Endpoint not found'
    });
});

app.use((err, req, res, next) => {
    if (res.headersSent) {
        return next(err);
    }

    if (err.type === 'entity.parse.failed') {
        return res.status(400).json({
            message: 'Invalid JSON request body'
        });
    }

    if (err.type === 'entity.too.large') {
        return res.status(413).json({
            message: 'Request body is too large'
        });
    }

    console.error(err.message);
    res.status(500).json({
        message: 'Server error'
    });
});

// ==================== SERVER ====================

if (require.main === module) {
    const PORT = 3000;
    const server = app.listen(PORT);

    server.on('listening', () => {
        console.log(`Server is running on port ${PORT}`);
    });

    server.on('error', (err) => {
        if (err.code === 'EADDRINUSE') {
            console.error(`Port ${PORT} is already in use. Server could not start.`);
        } else {
            console.error('Failed to start server:', err.message);
        }

        process.exitCode = 1;
    });
}

module.exports = app;

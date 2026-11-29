
require('dotenv').config();

const express = require('express');
const { nanoid } = require('nanoid');
const { Pool } = require('pg');

const app = express();

app.use(express.json());

const PORT = Number(process.env.PORT ?? 3000);
const BASE_URL = (process.env.BASE_URL || `http://localhost:${PORT}`).replace(/\/+$/, '');

// PostgreSQL Connection
const pool = new Pool({
    user: process.env.DB_USER,
    host: process.env.DB_HOST,
    database: process.env.DB_NAME,
    password: process.env.DB_PASSWORD,
    port: Number(process.env.DB_PORT)
});

// Home Route
app.get('/', (req, res) => {
    res.send('Welcome to URL Shortener API!');
});

// POST Route - Shorten URL
app.post('/shorten', async (req, res) => {

    console.log('POST /shorten request received');

    const originalUrl = req.body?.url;

    console.log('Received URL:', originalUrl);

    if (originalUrl === undefined || originalUrl === null) {
        return res.status(400).json({
            message: 'URL is required'
        });
    }

    if (typeof originalUrl !== 'string') {
        return res.status(400).json({
            message: 'URL must be a string'
        });
    }

    if (originalUrl.trim() === '') {
        return res.status(400).json({
            message: 'URL must not be empty'
        });
    }

    let parsedUrl;

    try {
        if (originalUrl !== originalUrl.trim()) {
            throw new Error('URL must not contain surrounding whitespace');
        }

        parsedUrl = new URL(originalUrl);
    } catch (err) {
        return res.status(400).json({
            message: 'URL must be a valid absolute HTTP or HTTPS URL'
        });
    }

    if (!['http:', 'https:'].includes(parsedUrl.protocol) || !parsedUrl.hostname) {
        return res.status(400).json({
            message: 'URL must be a valid absolute HTTP or HTTPS URL'
        });
    }

    const maxInsertAttempts = 5;
    let shortCode;
    let result;
    let insertError;

    for (let attempt = 0; attempt < maxInsertAttempts; attempt++) {
        shortCode = nanoid(6);

        try {
            result = await pool.query(
                'INSERT INTO urls (original_url, short_code) VALUES ($1, $2) RETURNING *',
                [originalUrl, shortCode]
            );
            break;
        } catch (err) {
            const isShortCodeCollision = err.code === '23505' && (
                err.constraint?.toLowerCase().includes('short_code') ||
                err.detail?.includes('(short_code)=')
            );

            if (isShortCodeCollision && attempt < maxInsertAttempts - 1) {
                continue;
            }

            insertError = err;
            break;
        }
    }

    if (insertError) {
        console.error('INSERT ERROR:', insertError.message);

        return res.status(500).json({
            message: 'Database Error',
            error: insertError.message
        });
    }

    console.log('Inserted data:', result.rows[0]);

    res.status(201).json({
        message: 'URL shortened successfully',
        originalUrl: originalUrl,
        shortCode: shortCode,
        shortUrl: `${BASE_URL}/${shortCode}`
    });

});

// GET Route - Redirect
app.get('/:shortCode', async (req, res) => {

    const shortCode = req.params.shortCode;

    try {

        const result = await pool.query(
            'SELECT original_url FROM urls WHERE short_code = $1',
            [shortCode]
        );

        if (result.rows.length === 0) {
            return res.status(404).send('URL not found');
        }

        const originalUrl = result.rows[0].original_url;

        console.log('Redirecting to:', originalUrl);

        res.redirect(originalUrl);

    } catch (err) {

        console.error('REDIRECT ERROR:', err.message);

        res.status(500).send('Server Error');

    }

});

// Start Server
async function startServer() {
    try {
        await pool.query('SELECT NOW()');
        console.log('PostgreSQL connected successfully!');

        app.listen(PORT, () => {
            console.log(`Server is running on port ${PORT}`);
        });
    } catch (err) {
        console.error(
            'Startup failed: PostgreSQL is unavailable. The Express server was not started.',
            err.message
        );

        try {
            await pool.end();
        } catch (closeErr) {
            console.error('Failed to close PostgreSQL connection pool:', closeErr.message);
        }

        process.exitCode = 1;
    }
}

startServer();

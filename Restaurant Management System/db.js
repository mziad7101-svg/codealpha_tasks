const { Pool } = require('pg');
const isTestMode = process.env.NODE_ENV === 'test';
const envPath = isTestMode ? '.env.test' : '.env';
const envResult = require('dotenv').config({
    path: envPath,
    override: isTestMode
});

if (envResult.error) {
    throw new Error(`Unable to load required ${envPath} configuration`);
}

if (isTestMode && process.env.DB_NAME !== 'restaurant_management_test') {
    throw new Error('Test mode requires DB_NAME=restaurant_management_test');
}

if (!isTestMode && process.env.DB_NAME === 'restaurant_management_test') {
    throw new Error('Normal application mode cannot use restaurant_management_test');
}

const requiredConfig = ['DB_USER', 'DB_HOST', 'DB_NAME', 'DB_PASSWORD', 'DB_PORT'];
if (requiredConfig.some((key) => !process.env[key])) {
    throw new Error(`Missing required database configuration in ${envPath}`);
}

const databasePort = Number(process.env.DB_PORT);
if (!Number.isInteger(databasePort) || databasePort < 1 || databasePort > 65535) {
    throw new Error(`Invalid DB_PORT in ${envPath}`);
}

const pool = new Pool({
    user: process.env.DB_USER,
    host: process.env.DB_HOST,
    database: process.env.DB_NAME,
    password: process.env.DB_PASSWORD,
    port: databasePort,
    options: '-c timezone=Africa/Cairo'
});

module.exports = pool;

# URL Shortener API

A simple URL Shortener API built using **Node.js, Express.js, and PostgreSQL**.

## Project Overview

This project converts valid long URLs into short URLs. It stores each URL and its generated short code in PostgreSQL, then redirects visitors from the short URL to the original URL.

## Technologies Used

- Node.js
- Express.js
- PostgreSQL
- JavaScript
- nanoid
- dotenv

## Features

- Generate six-character short codes using nanoid.
- Store original URLs and short codes in PostgreSQL.
- Retry a short-code insert if it collides with an existing `short_code` (up to five insert attempts total).
- Accept only valid absolute HTTP and HTTPS URLs.
- Redirect short URLs to their original URLs and return 404 for unknown codes.
- Configure database connection settings with environment variables.

## Installation

### 1. Clone the repository

```bash
git clone https://github.com/mziad7101-svg/CodeAlpha_URLShortener.git
```

### 2. Navigate to the project folder

```bash
cd CodeAlpha_URLShortener
```

### 3. Install dependencies

```bash
npm install
```

### 4. Create a `.env` file in the project root

Add your PostgreSQL connection settings:

```env
DB_USER=postgres
DB_HOST=localhost
DB_NAME=url_shortener
DB_PASSWORD=your_password
DB_PORT=5432
```

The server port and short URL base are optional.

`PORT` defaults to `3000`. If `BASE_URL` is not set, short URLs use `http://localhost:<PORT>`.

For example:

```env
PORT=4000
BASE_URL=https://short.example.com
```

The `BASE_URL` value should be the public base address without a short code. A trailing slash is optional.

### 5. Create the database table

Make sure PostgreSQL is running and create the `urls` table:

```sql
CREATE TABLE urls (
    id SERIAL PRIMARY KEY,
    original_url TEXT NOT NULL,
    short_code VARCHAR(10) UNIQUE NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
```

### 6. Start the server

Run the following command from the project folder:

```bash
node index.js
```

The server checks its PostgreSQL connection before listening. If the check succeeds, it starts on the configured `PORT` (or `3000` by default). If PostgreSQL is unavailable, startup fails and the Express server does not start.

## API Endpoints

### 1. Home Route

**GET /**

Returns the text:

```text
Welcome to URL Shortener API!
```

### 2. Shorten URL

**POST /shorten**

Request body must be JSON containing a valid absolute HTTP or HTTPS URL.

Other protocols, malformed URLs, missing values, non-string values, empty strings, and whitespace-only strings are rejected with HTTP 400.

Validation errors return a JSON object with a `message` such as:

- `URL is required`
- `URL must be a string`
- `URL must not be empty`
- `URL must be a valid absolute HTTP or HTTPS URL`

#### Request

```json
{
  "url": "https://www.youtube.com"
}
```

#### Successful Response (HTTP 201)

```json
{
  "message": "URL shortened successfully",
  "originalUrl": "https://www.youtube.com",
  "shortCode": "abc123",
  "shortUrl": "http://localhost:3000/abc123"
}
```

The `shortUrl` value uses `BASE_URL` and the generated code.

If a generated code conflicts with the database's unique `short_code` constraint, the endpoint generates another code and retries, up to five insert attempts total. Other database errors are not retried. If all attempts fail, the endpoint returns HTTP 500 with a JSON response containing `message: "Database Error"` and the database error.

### 3. Redirect to Original URL

**GET /:shortCode**

Example:

```text
http://localhost:3000/abc123
```

If the code exists, the server redirects to the stored original URL. If it does not exist, the response is HTTP 404 with `URL not found`. A database error during lookup returns HTTP 500 with `Server Error`.

## Database

The project uses PostgreSQL to store:

- ID
- Original URL
- Short code
- Creation date

The `short_code` column must have a unique constraint for collision detection and retries to work.

## Testing

There is no implemented automated test suite. The `npm test` script is currently a placeholder and exits with an error; it does not run tests.

## Author

**Ziad Mohamed**

GitHub: https://github.com/mziad7101-svg

## Internship

CodeAlpha Internship Program - 2026

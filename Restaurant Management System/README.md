# Restaurant Management System

A REST API for restaurant operations, built with Node.js, Express, and PostgreSQL.

## Features

- Menu, table, reservation, order, and inventory management.
- Recipe-based inventory deduction during order creation. Every ordered menu item must have a configured recipe. Missing recipes or insufficient stock return HTTP `409`. Stock deductions and order creation run in the same transaction.
- Daily sales reports for completed orders on a Cairo calendar date.
- Stock alerts for inventory items at or below their configured low-stock threshold.
- Exact order subtotal and total calculations using integer cents.

Inventory is not restored when an order is cancelled.

## Technology

- Node.js and Express.js
- PostgreSQL with `pg`
- `dotenv` for environment configuration
- Node.js built-in test runner

## Database Tables

- `menu_items`
- `restaurant_tables`
- `reservations`
- `orders`
- `order_items`
- `inventory`
- `menu_item_ingredients` — maps menu items to inventory ingredients and required quantities.

## Installation and Setup

1. Clone the repository and enter its directory:

   ```bash
   git clone https://github.com/mziad7101-svg/CodeAlpha_RestaurantManagementSystem.git
   cd CodeAlpha_RestaurantManagementSystem
   ```

2. Install dependencies:

   ```bash
   npm install
   ```

3. Create a PostgreSQL database for the application. In the project root, create `.env` with:

   ```env
   DB_USER=your_username
   DB_HOST=localhost
   DB_NAME=restaurant_management
   DB_PASSWORD=your_password
   DB_PORT=5432
   ```

   These are the required database settings used by the application. `.env` is ignored by Git.

4. Apply `schema.sql` once to the newly created, empty application database. It creates the project tables; it is not an incremental migration and should not be run repeatedly against a database that already has them.

5. Start the API:

   ```bash
   node index.js
   ```

   The server listens on port `3000` at `http://localhost:3000`.

### Test database configuration

Tests run in test mode and load `.env.test` instead of `.env`. Create `.env.test` with the same five settings, but set:

```env
DB_NAME=restaurant_management_test
```

Test mode refuses to connect unless the configured database name is exactly `restaurant_management_test`. Normal application mode refuses that database name. Keep `.env.test` private; it is ignored by Git. Apply `schema.sql` to the test database separately before running integration tests.

## API Endpoints

| Method | Endpoint | Description |
| --- | --- | --- |
| GET | `/` | Check that the API is running. |
| GET | `/menu` | List menu items. |
| GET | `/menu/:id` | Get a menu item. |
| POST | `/menu` | Create a menu item. |
| PUT | `/menu/:id` | Update a menu item. |
| DELETE | `/menu/:id` | Delete a menu item. |
| GET | `/tables` | List restaurant tables. |
| GET | `/tables/:id` | Get a table. |
| POST | `/tables` | Create a table. |
| PUT | `/tables/:id` | Update a table. |
| DELETE | `/tables/:id` | Delete a table. |
| GET | `/reservations` | List reservations. |
| GET | `/reservations/:id` | Get a reservation. |
| POST | `/reservations` | Create a reservation. |
| PUT | `/reservations/:id` | Update a reservation. |
| DELETE | `/reservations/:id` | Cancel a reservation by setting its status to `cancelled`. |
| GET | `/orders` | List orders. |
| GET | `/orders/:id` | Get an order and its items. |
| POST | `/orders` | Create an order and deduct its configured recipe ingredients. |
| PUT | `/orders/:id/status` | Update an order status. |
| GET | `/reports/daily-sales?date=YYYY-MM-DD` | Report sales for completed orders on that calendar date in `Africa/Cairo`. The date is required. |
| GET | `/inventory` | List inventory items, including their low-stock flag. |
| GET | `/inventory/alerts` | List items whose quantity is at or below a non-NULL low-stock threshold. |
| GET | `/inventory/:id` | Get an inventory item. |
| POST | `/inventory` | Create an inventory item. |
| PUT | `/inventory/:id` | Update an inventory item. |
| DELETE | `/inventory/:id` | Delete an inventory item. |

## Inventory Deduction

Recipes are stored by menu item ID in `menu_item_ingredients`. Recipe quantities use the same unit as their linked inventory item; the application does not convert units. Configure a recipe for every menu item that should be orderable. If an order contains an item without a recipe, or the required stock is insufficient, order creation returns HTTP `409`.

For a valid order, the application aggregates quantities for shared ingredients, locks inventory rows in ascending ID order, checks all required stock, and deducts inventory in the same transaction as creating the order and order items. A failure rolls back the transaction. Cancelling an order does not restore deducted inventory.

## Daily Sales Report

`GET /reports/daily-sales?date=YYYY-MM-DD` reports completed orders for the requested calendar date in the `Africa/Cairo` timezone. Pending, cancelled, and NULL-status orders are excluded.

## Stock Alerts

`GET /inventory/alerts` returns inventory items whose quantity is less than or equal to their configured threshold. Items with a NULL threshold are excluded. This endpoint only reports stock levels; it does not change inventory or create purchase orders.

## Testing

Run the automated suite with:

```bash
npm test
```

The package script uses Node.js's built-in test runner with sequential test-file execution. The project currently has 29 test definitions across integration suites covering order processing, recipe-based deductions, shared ingredients, rollback and concurrency, money precision, Daily Sales, and Stock Alerts.

Integration tests use `restaurant_management_test`. Test configuration fails closed unless that is the configured database, and fixture helpers verify `current_database()` before writes and clean up test data. Menu, Tables, and Reservations do not currently have equivalent API integration test suites.

## Optional Features

Daily Sales and Stock Alerts are implemented. An admin access panel is not included.

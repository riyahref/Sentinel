# Welcome to Sentinel! 🚀 (A Beginner Backend Developer's Guide)

Hello! If you are new to backend development or just joining the Sentinel project, don't panic! This guide is written exactly for you. We will explain **what** this project is, **why** we built it this way, and **how** every piece of code fits together using simple, real-world analogies.

---

## 1. What is Sentinel? 👁️
Imagine you run 50 websites or microservices for a client. How do you know if one of them crashes at 3:00 AM? You can't sit and refresh 50 pages all night.

**Sentinel** is an automated system that checks if websites are alive.
1. You tell Sentinel: *"Hey, check `https://mywebsite.com` every 10 seconds. I expect a status code `200 OK` back."*
2. Sentinel automatically goes and triggers a request (a "ping") to `mywebsite.com` every 10 seconds.
3. Sentinel measures how long it took (latency in milliseconds), whether it succeeded, or what error occurred.
4. Sentinel saves all these records safely in a database so you can look at graphs later.

---

## 2. Why it has 3 parts (The Microservices Design) 🧩
Instead of building one giant application (a monolith), Sentinel is split into **three separate services** that run independently. They talk to each other using a database (**PostgreSQL**) and a smart message queue (**Redis**).

Here are the three modules:

```mermaid
graph TD
  User((User/Admin)) -->|1. Register Service| API[REST API Service]
  API -->|2. Writes Registry Info| DB[(PostgreSQL Database)]
  Collector[Collector Service] -->|3. Polls Registry| DB
  Collector -->|4. Pings| Target[Target Websites/APIs]
  Collector -->|5. Pushes Results| Queue[(Redis Streams Queue)]
  Queue -->|6. Reads Stream| Worker[Worker Service]
  Worker -->|7. Saves History Logs| DB
```

Let's look at each part using a restaurant analogy:

### A. The REST API Service (`packages/api`)
*   **The Analogy:** **The Receptionist**.
*   **What it does:** It runs a web server. It provides endpoints (like `POST /v1/services`) so users or administrative panels can register, listen, update, or remove websites that need monitoring.
*   **Database interaction:** It writes to/reads from the `services` table in PostgreSQL.

### B. The Collector Service (`packages/collector`)
*   **The Analogy:** **The Scouts / Postmen**.
*   **What it does:** It periodically looks at the registry to see what websites it needs to ping. If it finds `google.com` needs a ping every 10 seconds, it sets up an internal timer. Every time the timer tick-tocks, it makes a lightweight web call to `google.com`.
*   **Queue interaction:** Instead of directly writing the results to PostgreSQL (which could slow it down if PostgreSQL is busy), it writes the check results into a **Redis Stream** queue and immediately goes back to setting timers.

### C. The Worker Service (`packages/worker`)
*   **The Analogy:** **The Accountant**.
*   **What it does:** It sits in a continuous loop reading messages from the **Redis Stream** queue.
*   **Database interaction:** For every check result the Collector threw into the queue, the Worker validates the format and writes it durably into the `checks` table in PostgreSQL.

---

## 3. Why use Redis Streams? (The Sushi Conveyor Belt) 🍣
Why doesn't the Collector just save results directly to PostgreSQL?

Imagine a sushi restaurant:
*   The **Collector** is a chef making sushi plates (website check results) very fast.
*   The **PostgreSQL Database** is a customer eating them.
*   If the database gets full or slows down (maybe it's executing a huge report), the chef shouldn't have to pause cooking and wait.
*   Instead, we put a conveyor belt (**Redis stream**) in the middle. The chef drops plates on the conveyor belt and keeps making more. The **Worker** represents staff picking plates off the belt and storing them. If the database goes offline temporarily, the plates just sit safely on the belt. Once the database comes back online, the Worker speed-drains the belt. No data is lost!

---

## 4. The Layered Code Structure 🏢
All our services follow a strict layout system. This separates responsibilities so your code doesn't turn into spaghetti.

Here is the flow of code for any HTTP request inside the API service:

`Routes` ➡️ `Validators` ➡️ `Controllers` ➡️ `Services` ➡️ `Repositories` ➡️ `Database`

### 1. Routes (Wired Connections)
*   **What it does:** Only maps the URL path and HTTP request verb (like `/services` and `POST`) to a controller function.
*   **Rule:** No business logic, no data editing.

### 2. Validators (The Security Guard)
*   **What it does:** Uses a library called **Zod** to inspect the data sent by the user (like checking if the URL is valid, check interval is a positive number, etc.).
*   **Rule:** If the user sends bad data, it rejects it immediately with a `400 Bad Request` before it ever touches our controller.

### 3. Controllers (The Reception Desk)
*   **What it does:** Extracts data from the incoming Express request (e.g. `req.body` or `req.params`) and forwards it to the Service layer. It then sends back the status code (like `201 Created` or `200 OK`).
*   **Rule:** No direct SQL queries, no direct database contact. Very thin.

### 4. Services (The Kitchen / Core Logic)
*   **What it does:** The brain of the application. It applies application rules (e.g., *"A service cannot have a timeout longer than its check interval"*).
*   **Rule:** Standard TypeScript.

### 5. Repositories (The Vault/Accountant)
*   **What it does:** The **only** layer allowed to write SQL or talk directly to the database.
*   **Rule:** Contains database queries and raw mappings.

---

## 5. Key Concept: Idempotency (Preventing Duplicates) 🔄
What happens if the Worker reads a check result from Redis, writes it to PostgreSQL, but the network crashes before acknowledging it to Redis? Redis will send the same check result to the Worker again. 

If we aren't careful, we will write duplicate rows for the same check in our database.

We solved this using a database Unique Constraint:
*   We made `(service_id, checked_at)` unique in the `checks` table.
*   In the Repository SQL query, we write `ON CONFLICT (service_id, checked_at) DO NOTHING`.
*   If Postgres gets the exact same check log twice, it simply ignores the second copy and does nothing, preventing duplicates automatically!

---

## 6. How to Start the Project Locally 💻

### Prerequisites
Make sure you have:
1.  **Node.js** (v18 or higher)
2.  **PostgreSQL** running locally on port `5432` (with database named `sentinel`)
3.  **Redis** running locally on port `6379`

### Environment Configuration
At the root of the project, there is a `.env` file. It holds the configurations for all services:
```ini
PORT=3000
DATABASE_URL=postgres://postgres:Riya%40123@localhost:5432/sentinel
REDIS_URL=redis://localhost:6379
```

### Running the Services
From the root folder, run:
```powershell
# 1. Install all dependencies across all packages
npm install

# 2. Compile TypeScript
npm run build

# 3. Start the API Server (runs database migrations automatically on boot!)
npm run dev:api

# 4. Start the Collector (in a separate terminal)
npm run dev:collector

# 5. Start the Worker (in a third terminal)
npm run dev:worker
```

*Welcome aboard! Feel free to ask questions or explore the packages under the `packages/` directory.*

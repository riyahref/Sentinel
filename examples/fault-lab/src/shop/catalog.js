"use strict";

async function listProducts({ db, newRelease }) {
  const { rows } = await db.query("SELECT id, name, price FROM products ORDER BY id LIMIT 20");
  // The new release returns a page object, but the template still expects a list.
  const products = newRelease ? { items: rows } : rows;
  return products.map(({ name }) => name);
}

async function readProducts({ db }) {
  return (await db.query("SELECT id, name, price FROM products ORDER BY id LIMIT 20")).rows;
}

async function discounts({ db, newRelease }) {
  return (await db.query(newRelease ? "SELECT id, discount FROM products LIMIT 20" : "SELECT id, price FROM products LIMIT 20")).rows;
}

/** Every product with the ones that cost the same. */
async function similarProducts({ db }) {
  const query = "SELECT count(*) FROM products a JOIN products b ON a.price <> b.price AND a.name < b.name";
  return (await db.query(query)).rows[0];
}

function pathOf(category) {
  return category.parent ? `${pathOf(category.parent)}/${category.name}` : category.name;
}

/** An editor can make a category its own ancestor. */
async function breadcrumbs({ newData }) {
  const shoes = { name: "Shoes", parent: null };
  const boots = { name: "Boots", parent: shoes };
  if (newData) shoes.parent = boots;
  return pathOf(boots);
}

/** The search index lists where each product is stored. */
async function searchIndex({ newData }) {
  const hits = [{ sku: "A-7", source: newData ? undefined : { databaseId: 3 } }];
  return hits.map((hit) => hit.source.databaseId);
}

module.exports = { listProducts, readProducts, discounts, similarProducts, breadcrumbs, searchIndex };

const fs = require('fs/promises');
const path = require('path');
const { randomUUID } = require('crypto');

const DATA_FILE = path.join(__dirname, '..', '..', 'data', 'books.json');
const REQUIRED_FIELDS = ['title', 'author'];
const MIN_YEAR = 1450;

function checkText(field, value) {
  const isValid = typeof value === 'string' && value.trim() !== '';
  return isValid ? null : `${field} must be a non-empty string`;
}

// One rule per field: returns an error message, or null when the value is valid.
const rules = {
  title: (value) => checkText('title', value),
  author: (value) => checkText('author', value),
  year: (value) => {
    const maxYear = new Date().getFullYear();
    const isValid = Number.isInteger(value) && value >= MIN_YEAR && value <= maxYear;
    return isValid ? null : `year must be an integer between ${MIN_YEAR} and ${maxYear}`;
  },
  isRead: (value) => (typeof value === 'boolean' ? null : 'isRead must be a boolean'),
};

function validateBook(input, { partial = false } = {}) {
  const errors = [];
  for (const [field, check] of Object.entries(rules)) {
    if (Object.hasOwn(input, field)) {
      const message = check(input[field]);
      if (message) errors.push(message);
    } else if (!partial && REQUIRED_FIELDS.includes(field)) {
      errors.push(`${field} is required`);
    }
  }
  return errors;
}

// Keeps only the fields of the variant, so id, dates and unknown fields cannot be set by a client.
function pickFields(input) {
  const fields = Object.keys(rules).filter((field) => Object.hasOwn(input, field));
  return Object.fromEntries(fields.map((field) => [field, input[field]]));
}

let queue = Promise.resolve();

// Runs file operations one at a time, so parallel requests cannot overwrite each other's changes.
function inQueue(operation) {
  return async (...args) => {
    const previous = queue;
    let release;
    queue = new Promise((resolve) => { release = resolve; });
    await previous;
    try {
      return await operation(...args);
    } finally {
      release();
    }
  };
}

async function writeAll(books) {
  await fs.mkdir(path.dirname(DATA_FILE), { recursive: true });
  await fs.writeFile(DATA_FILE, `${JSON.stringify(books, null, 2)}\n`, 'utf8');
}

async function readAll() {
  try {
    return JSON.parse(await fs.readFile(DATA_FILE, 'utf8'));
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    await writeAll([]);
    return [];
  }
}

async function findAll({ author } = {}) {
  const books = await readAll();
  if (author === undefined) return books;
  return books.filter((book) => book.author.toLowerCase() === author.toLowerCase());
}

async function findById(id) {
  const books = await readAll();
  return books.find((book) => book.id === id) ?? null;
}

async function create(input) {
  const books = await readAll();
  const now = new Date().toISOString();
  const book = { id: randomUUID(), ...pickFields(input), createdAt: now, updatedAt: now };
  books.push(book);
  await writeAll(books);
  return book;
}

async function replace(id, input) {
  const books = await readAll();
  const index = books.findIndex((book) => book.id === id);
  if (index === -1) return null;
  const { createdAt } = books[index];
  books[index] = { id, ...pickFields(input), createdAt, updatedAt: new Date().toISOString() };
  await writeAll(books);
  return books[index];
}

async function update(id, input) {
  const books = await readAll();
  const index = books.findIndex((book) => book.id === id);
  if (index === -1) return null;
  books[index] = { ...books[index], ...pickFields(input), updatedAt: new Date().toISOString() };
  await writeAll(books);
  return books[index];
}

async function remove(id) {
  const books = await readAll();
  const remaining = books.filter((book) => book.id !== id);
  if (remaining.length === books.length) return false;
  await writeAll(remaining);
  return true;
}

module.exports = {
  validateBook,
  findAll: inQueue(findAll),
  findById: inQueue(findById),
  create: inQueue(create),
  replace: inQueue(replace),
  update: inQueue(update),
  remove: inQueue(remove),
};

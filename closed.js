'use strict';

/* Leagues that are gone. Their login, items, orders and requests don't show or work any more.
   What is saved about them stays in the database, so removing a league from this list brings it back. */
module.exports = new Set(['vlo', 'statzone']);

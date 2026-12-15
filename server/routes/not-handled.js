"use strict";

// A route module returns NOT_HANDLED when the request is not one of its routes,
// so the server tries the next module. Any other return value means "handled".
const NOT_HANDLED = Symbol("route not handled");

module.exports = { NOT_HANDLED };

// Checks body, query and params against a schema from validation/schemas.js.
const AppError = require('../utils/AppError');
const { validateSchema } = require('../utils/validators');

function validate(schema, source = 'body') {
  return (req, res, next) => {
    const { value, errors } = validateSchema(schema, req[source]);
    if (errors.length > 0) {
      throw AppError.badRequest('Some fields are invalid.', errors);
    }
    req.valid = req.valid || {};
    req.valid[source] = value;
    next();
  };
}

module.exports = validate;

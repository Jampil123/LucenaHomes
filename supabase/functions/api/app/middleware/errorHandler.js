// GENERATED from services/api/src/middleware/errorHandler.js by services/api/scripts/build-edge.mjs — do not edit.

function errorHandler(err, req, res, next) {
  console.error(`[api] ${err.status || 500} ${err.code ?? ''} ${err.message}`);
  // PostgREST PGRST116: .single() found 0 rows — treat as 404
  if (err.code === 'PGRST116') {
    return res.status(404).json({ error: 'Resource not found' });
  }
  const status = err.status || 500;
  res.status(status).json({ error: err.message || 'Internal Server Error' });
}

export default errorHandler;
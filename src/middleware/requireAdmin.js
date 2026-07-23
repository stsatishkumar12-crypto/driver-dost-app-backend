import { ApiError } from '../utils/ApiError.js';

/**
 * Requires the authenticated user to be an ADMIN. Must run after requireAuth.
 */ 
export function requireAdmin(req, _res, next) {
  if (!req.user || req.user.role !== 'ADMIN') {
    throw ApiError.forbidden('Admin access only');
  }
  next();
}

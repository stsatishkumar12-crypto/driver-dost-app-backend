import { Router } from 'express';
import * as adminController from '../controllers/admin.controller.js';
import { requireAuth } from '../middleware/auth.js';
import { requireAdmin } from '../middleware/requireAdmin.js';
import { validate } from '../middleware/validate.js';
import { adminLoginSchema } from '../validators/schemas.js';

const router = Router();

// Public: admin login (email + password).
router.post('/auth/login', validate(adminLoginSchema), adminController.login);

// Everything below requires an ADMIN session.
router.use(requireAuth, requireAdmin);

router.get('/auth/me', adminController.me);
router.get('/stats/overview', adminController.overview);
router.get('/stats/charts', adminController.chartStats);
router.get('/bookings', adminController.listBookings);

router.get('/users', adminController.listUsers);
router.get('/users/:id', adminController.getUser);
router.get('/users/:id/bookings', adminController.listUserBookings);

router.get('/drivers', adminController.listDrivers);
router.get('/drivers/:id', adminController.getDriver);
router.get('/drivers/:id/bookings', adminController.listDriverBookings);

export default router;

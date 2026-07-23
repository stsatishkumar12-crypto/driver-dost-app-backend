import { asyncHandler } from '../utils/asyncHandler.js';
import { publicUser } from '../services/auth.service.js';
import * as adminService from '../services/admin.service.js';

export const login = asyncHandler(async (req, res) => {
  const result = await adminService.adminLogin(req.body);
  res.json({ success: true, data: result });
});

export const me = asyncHandler(async (req, res) => {
  res.json({ success: true, data: publicUser(req.user) });
});

export const overview = asyncHandler(async (_req, res) => {
  res.json({ success: true, data: await adminService.overview() });
});

export const chartStats = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await adminService.chartStats(req.query) });
});

export const listBookings = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await adminService.listBookings(req.query) });
});

export const listUsers = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await adminService.listUsers(req.query) });
});

export const getUser = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await adminService.getUser(req.params.id) });
});

export const listUserBookings = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await adminService.listUserBookings(req.params.id, req.query) });
});

export const listDrivers = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await adminService.listDrivers(req.query) });
});

export const getDriver = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await adminService.getDriver(req.params.id) });
});

export const listDriverBookings = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await adminService.listDriverBookings(req.params.id, req.query) });
});

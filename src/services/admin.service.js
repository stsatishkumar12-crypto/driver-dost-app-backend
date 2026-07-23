import { prisma } from '../config/prisma.js';
import { ApiError } from '../utils/ApiError.js';
import { verifyPassword, hashPassword } from '../utils/password.js';
import { signAuthToken } from '../utils/jwt.js';
import { parsePagination, paginated } from '../utils/pagination.js';

// A throwaway hash so login always runs one scrypt regardless of whether the email
// maps to an admin — equalises timing (no admin-email enumeration by latency).
const DUMMY_HASH = hashPassword('invalid-placeholder');

// ── Auth ──────────────────────────────────────────────────────────────────
export async function adminLogin({ email, password }) {
  const user = await prisma.user.findUnique({ where: { email } });
  const isAdmin = user?.role === 'ADMIN';
  const ok = verifyPassword(password, isAdmin ? user.passwordHash : DUMMY_HASH);
  if (!isAdmin || !ok) {
    throw ApiError.unauthorized('Invalid admin credentials');
  }
  return {
    token: signAuthToken(user),
    admin: { id: user.id, name: user.name, email: user.email, role: user.role },
  };
}

// Whitelist sort columns to avoid arbitrary orderBy injection.
function orderByFrom(query, allowed, fallback) {
  const sortBy = allowed.includes(query.sortBy) ? query.sortBy : fallback;
  const order = query.order === 'asc' ? 'asc' : 'desc';
  return { [sortBy]: order };
}

const ci = (v) => ({ contains: v, mode: 'insensitive' });

// A booking shaped for admin tables (route: pickup → destination).
function toRide(b) {
  return {
    id: b.id,
    type: b.type,
    status: b.status,
    amount: Number(b.amount || 0),
    paymentMethod: b.paymentMethod,
    paymentStatus: b.paymentStatus,
    distanceKm: b.distanceKm,
    pickupLabel: b.pickupLabel,
    pickupAddress: b.pickupAddress,
    destinationLabel: b.destinationLabel,
    destinationAddress: b.destinationAddress,
    scheduledAt: b.scheduledAt,
    createdAt: b.createdAt,
    driver: b.driver ? { id: b.driver.id, name: b.driver.name, code: b.driver.code } : null,
    rider: b.user ? { id: b.user.id, name: b.user.name, phone: b.user.phone } : null,
  };
}

// ── Overview ──────────────────────────────────────────────────────────────
export async function overview() {
  const [totalUsers, totalDrivers, onlineDrivers, totalRides, activeRides, revenue] =
    await Promise.all([
      prisma.user.count({ where: { role: 'USER' } }),
      prisma.driver.count(),
      prisma.driver.count({ where: { isAvailable: true } }),
      prisma.booking.count(),
      prisma.booking.count({ where: { status: { in: ['ACCEPTED', 'ARRIVING', 'ONGOING'] } } }),
      prisma.booking.aggregate({ where: { status: 'COMPLETED' }, _sum: { amount: true } }),
    ]);
  return {
    totalUsers,
    totalDrivers,
    onlineDrivers,
    totalRides,
    activeRides,
    totalRevenue: Number(revenue._sum.amount || 0),
  };
}

// ── Charts ────────────────────────────────────────────────────────────────
const dayKey = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Time-series + breakdowns for the dashboard charts. */
export async function chartStats(query) {
  const days = Math.min(90, Math.max(7, parseInt(query.days, 10) || 14));
  const since = new Date();
  since.setHours(0, 0, 0, 0);
  since.setDate(since.getDate() - (days - 1));

  // Per-day rides, completed-revenue, new users & new drivers (bucketed in JS to
  // stay timezone-consistent). Powers the trend charts + the KPI-tile sparklines.
  const [rideRows, userRows, driverRows] = await Promise.all([
    prisma.booking.findMany({
      where: { createdAt: { gte: since } },
      select: { createdAt: true, amount: true, status: true },
    }),
    prisma.user.findMany({ where: { role: 'USER', createdAt: { gte: since } }, select: { createdAt: true } }),
    prisma.driver.findMany({ where: { createdAt: { gte: since } }, select: { createdAt: true } }),
  ]);
  const buckets = new Map();
  for (let i = 0; i < days; i++) {
    const d = new Date(since);
    d.setDate(since.getDate() + i);
    buckets.set(dayKey(d), { date: dayKey(d), rides: 0, revenue: 0, users: 0, drivers: 0 });
  }
  for (const b of rideRows) {
    const slot = buckets.get(dayKey(new Date(b.createdAt)));
    if (!slot) continue;
    slot.rides += 1;
    if (b.status === 'COMPLETED') slot.revenue += Number(b.amount || 0);
  }
  for (const u of userRows) {
    const slot = buckets.get(dayKey(new Date(u.createdAt)));
    if (slot) slot.users += 1;
  }
  for (const dr of driverRows) {
    const slot = buckets.get(dayKey(new Date(dr.createdAt)));
    if (slot) slot.drivers += 1;
  }

  const statusRows = await prisma.booking.groupBy({ by: ['status'], _count: { _all: true } });
  const statusBreakdown = statusRows.map((r) => ({ status: r.status, count: r._count._all }));

  const topRev = await prisma.booking.groupBy({
    by: ['driverId'],
    where: { status: 'COMPLETED', driverId: { not: null } },
    _sum: { amount: true },
    _count: { _all: true },
    orderBy: { _sum: { amount: 'desc' } },
    take: 5,
  });
  const ids = topRev.map((r) => r.driverId);
  const drivers = ids.length
    ? await prisma.driver.findMany({
        where: { id: { in: ids } },
        select: { id: true, name: true, code: true, rating: true, ratingCount: true, isAvailable: true, photoUrl: true },
      })
    : [];
  const dmap = Object.fromEntries(drivers.map((d) => [d.id, d]));
  const topDrivers = topRev.map((r) => {
    const d = dmap[r.driverId] || {};
    return {
      id: r.driverId,
      name: d.name || 'Driver',
      code: d.code || '',
      revenue: Number(r._sum.amount || 0),
      completedRides: r._count._all,
      rating: Number(d.rating || 0),
      ratingCount: d.ratingCount || 0,
      isAvailable: !!d.isAvailable,
      photoUrl: d.photoUrl || null,
    };
  });

  return { days, series: [...buckets.values()], statusBreakdown, topDrivers };
}

/** Global recent bookings (paginated, newest first) for the dashboard table. */
export async function listBookings(query) {
  const { skip, take, page, limit } = parsePagination(query);
  const where = query.status ? { status: query.status } : {};
  const [rows, total] = await Promise.all([
    prisma.booking.findMany({
      where,
      skip,
      take,
      orderBy: { createdAt: 'desc' },
      include: {
        user: { select: { id: true, name: true, phone: true } },
        driver: { select: { id: true, name: true, code: true } },
      },
    }),
    prisma.booking.count({ where }),
  ]);
  return paginated(rows.map(toRide), total, page, limit);
}

// ── Users ─────────────────────────────────────────────────────────────────
export async function listUsers(query) {
  const { skip, take, page, limit } = parsePagination(query);
  const search = query.search?.trim();
  const where = {
    role: 'USER',
    ...(search
      ? { OR: [{ name: ci(search) }, { phone: ci(search) }, { email: ci(search) }] }
      : {}),
  };
  const orderBy = orderByFrom(query, ['createdAt', 'name', 'walletBalance'], 'createdAt');

  const [rows, total] = await Promise.all([
    prisma.user.findMany({
      where,
      skip,
      take,
      orderBy,
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        provider: true,
        passwordHash: true,
        isPhoneVerified: true,
        walletBalance: true,
        createdAt: true,
        _count: { select: { bookings: true } },
      },
    }),
    prisma.user.count({ where }),
  ]);

  const data = rows.map((u) => ({
    id: u.id,
    name: u.name,
    email: u.email,
    phone: u.phone,
    provider: u.provider, // auth method (PASSWORD / PHONE / GOOGLE)
    hasPassword: !!u.passwordHash, // never expose the hash itself
    isPhoneVerified: u.isPhoneVerified,
    walletBalance: Number(u.walletBalance || 0),
    ridesCount: u._count.bookings,
    createdAt: u.createdAt,
  }));
  return paginated(data, total, page, limit);
}

export async function getUser(id) {
  const u = await prisma.user.findUnique({
    where: { id },
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      role: true,
      provider: true,
      passwordHash: true,
      photoUrl: true,
      isPhoneVerified: true,
      walletBalance: true,
      createdAt: true,
    },
  });
  if (!u || u.role !== 'USER') throw ApiError.notFound('User not found');

  const [totalRides, completedRides, spent] = await Promise.all([
    prisma.booking.count({ where: { userId: id } }),
    prisma.booking.count({ where: { userId: id, status: 'COMPLETED' } }),
    // Same COMPLETED basis as platform/driver revenue so figures reconcile.
    prisma.booking.aggregate({ where: { userId: id, status: 'COMPLETED' }, _sum: { amount: true } }),
  ]);

  const { passwordHash, ...rest } = u;
  return {
    user: { ...rest, walletBalance: Number(u.walletBalance || 0), hasPassword: !!passwordHash },
    stats: { totalRides, completedRides, totalSpent: Number(spent._sum.amount || 0) },
  };
}

export async function listUserBookings(id, query) {
  const exists = await prisma.user.findUnique({ where: { id }, select: { role: true } });
  if (!exists || exists.role !== 'USER') throw ApiError.notFound('User not found');
  const { skip, take, page, limit } = parsePagination(query);
  const where = { userId: id };
  const [rows, total] = await Promise.all([
    prisma.booking.findMany({
      where,
      skip,
      take,
      orderBy: { createdAt: 'desc' },
      include: { driver: { select: { id: true, name: true, code: true } } },
    }),
    prisma.booking.count({ where }),
  ]);
  return paginated(rows.map(toRide), total, page, limit);
}

// ── Drivers ───────────────────────────────────────────────────────────────
export async function listDrivers(query) {
  const { skip, take, page, limit } = parsePagination(query);
  const search = query.search?.trim();
  const where = search
    ? {
        OR: [
          { name: ci(search) },
          { code: ci(search) },
          { phone: ci(search) },
          { user: { email: ci(search) } },
        ],
      }
    : {};
  const orderBy = orderByFrom(query, ['createdAt', 'name', 'rating', 'ratingCount'], 'createdAt');

  const [rows, total] = await Promise.all([
    prisma.driver.findMany({
      where,
      skip,
      take,
      orderBy,
      include: {
        user: { select: { email: true, phone: true, provider: true, passwordHash: true } },
        _count: { select: { bookings: true } },
      },
    }),
    prisma.driver.count({ where }),
  ]);

  // Completed-ride revenue per driver on this page (single grouped query).
  const ids = rows.map((r) => r.id);
  const rev = ids.length
    ? await prisma.booking.groupBy({
        by: ['driverId'],
        where: { driverId: { in: ids }, status: 'COMPLETED' },
        _sum: { amount: true },
      })
    : [];
  const revMap = Object.fromEntries(rev.map((r) => [r.driverId, Number(r._sum.amount || 0)]));

  const data = rows.map((d) => ({
    id: d.id,
    code: d.code,
    name: d.name,
    phone: d.phone || d.user?.phone || null,
    email: d.user?.email ?? null,
    provider: d.user?.provider ?? null,
    hasPassword: !!d.user?.passwordHash,
    rating: Number(d.rating || 0),
    ratingCount: d.ratingCount,
    isVerified: d.isVerified,
    isAvailable: d.isAvailable,
    ridesCount: d._count.bookings,
    totalRevenue: revMap[d.id] || 0,
    createdAt: d.createdAt,
  }));
  return paginated(data, total, page, limit);
}

export async function getDriver(id) {
  const d = await prisma.driver.findUnique({
    where: { id },
    include: {
      user: { select: { id: true, email: true, phone: true, provider: true, passwordHash: true } },
    },
  });
  if (!d) throw ApiError.notFound('Driver not found');

  const [totalRides, completedRides, cancelledRides, revenue] = await Promise.all([
    prisma.booking.count({ where: { driverId: id } }),
    prisma.booking.count({ where: { driverId: id, status: 'COMPLETED' } }),
    prisma.booking.count({ where: { driverId: id, status: 'CANCELLED' } }),
    prisma.booking.aggregate({ where: { driverId: id, status: 'COMPLETED' }, _sum: { amount: true } }),
  ]);

  return {
    driver: {
      id: d.id,
      code: d.code,
      name: d.name,
      title: d.title,
      photoUrl: d.photoUrl,
      phone: d.phone || d.user?.phone || null,
      email: d.user?.email ?? null,
      provider: d.user?.provider ?? null,
      hasPassword: !!d.user?.passwordHash,
      rating: Number(d.rating || 0),
      ratingCount: d.ratingCount,
      isVerified: d.isVerified,
      isAvailable: d.isAvailable,
      lat: d.lat,
      lng: d.lng,
      createdAt: d.createdAt,
    },
    stats: {
      totalRevenue: Number(revenue._sum.amount || 0),
      totalRides,
      completedRides,
      cancelledRides,
    },
  };
}

export async function listDriverBookings(id, query) {
  const exists = await prisma.driver.findUnique({ where: { id }, select: { id: true } });
  if (!exists) throw ApiError.notFound('Driver not found');
  const { skip, take, page, limit } = parsePagination(query);
  const where = { driverId: id };
  const [rows, total] = await Promise.all([
    prisma.booking.findMany({
      where,
      skip,
      take,
      orderBy: { createdAt: 'desc' },
      include: { user: { select: { id: true, name: true, phone: true } } },
    }),
    prisma.booking.count({ where }),
  ]);
  return paginated(rows.map(toRide), total, page, limit);
}

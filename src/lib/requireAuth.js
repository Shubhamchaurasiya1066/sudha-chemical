import 'server-only';
import { cookies } from 'next/headers';
import { decrypt } from '@/lib/auth';
import { query } from '@/lib/db';
import { NextResponse } from 'next/server';

// ==========================================
// AUTHENTICATED USER
// ==========================================

export async function getAuthenticatedUser() {
  const cookieStore = await cookies();
  const token = cookieStore.get('session')?.value;

  if (!token) return null;

  const session = await decrypt(token);

  if (!session) return null;

  const users = await query({
    query: `
      SELECT
        id,
        username,
        name,
        role,
        can_manage_employees,
        can_manage_salary_slips,
        can_manage_freights,
        can_create_products
      FROM users
      WHERE id = ?
      LIMIT 1
    `,
    values: [session.userId]
  });

  const user = users[0];

  if (!user || user.username !== session.username) {
    return null;
  }

  const role = user.role || 'staff';

  if (!['admin', 'staff'].includes(role)) {
    return null;
  }

  const isAdmin = role === 'admin';

  return {
    id: user.id,
    username: user.username,
    name: user.name || user.username,
    role,

    permissions: {
      can_manage_employees:
        isAdmin || user.can_manage_employees === true,

      can_manage_salary_slips:
        isAdmin || user.can_manage_salary_slips === true,

      can_manage_freights:
        isAdmin || user.can_manage_freights === true,

      can_create_products:
        isAdmin || user.can_create_products === true
    }
  };
}

// ==========================================
// ROLE-BASED AUTHENTICATION
// ==========================================

export async function requireAuth(
  allowedRoles = ['admin', 'staff']
) {
  const user = await getAuthenticatedUser();

  if (!user) {
    return {
      user: null,
      error: NextResponse.json(
        { error: 'Unauthorized. Please login.' },
        { status: 401 }
      )
    };
  }

  if (!allowedRoles.includes(user.role)) {
    return {
      user: null,
      error: NextResponse.json(
        { error: 'Access denied' },
        { status: 403 }
      )
    };
  }

  return { user, error: null };
}

// ==========================================
// USER-WISE PERMISSION AUTHENTICATION
// ==========================================

export async function requirePermission(permission) {
  const { user, error } = await requireAuth([
    'admin',
    'staff'
  ]);

  if (error) {
    return { user: null, error };
  }

  const validPermissions = [
    'can_manage_employees',
    'can_manage_salary_slips',
    'can_manage_freights',
    'can_create_products'
  ];

  if (!validPermissions.includes(permission)) {
    return {
      user: null,
      error: NextResponse.json(
        { error: 'Invalid permission configuration' },
        { status: 500 }
      )
    };
  }

  if (user.permissions[permission] !== true) {
    return {
      user: null,
      error: NextResponse.json(
        { error: 'Access denied. Permission required.' },
        { status: 403 }
      )
    };
  }

  return { user, error: null };
}
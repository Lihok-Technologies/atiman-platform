/**
 * Role-Based Access Control (RBAC) Middleware
 */

const { checkPermission, hasPermission } = require('../config/permissions');

/**
 * Middleware factory to check permission for a resource/action
 * @param {string} resource - Resource name (e.g., 'WORK_ORDERS')
 * @param {string} action - Action name (e.g., 'CREATE')
 * @param {Function} ownershipCheck - Optional function to determine ownership (req) => boolean
 */
const requirePermission = (resource, action, ownershipCheck = null) => {
  return (req, res, next) => {
    const role = req.user?.role;
    
    if (!role) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required'
      });
    }

    const level = checkPermission(role, resource, action);
    
    if (level === 'all') {
      return next();
    }
    
    if (level === 'own') {
      // If ownership check function provided, use it
      if (ownershipCheck) {
        const isOwn = ownershipCheck(req);
        if (isOwn) {
          return next();
        }
      } else {
        // Default: allow (route handler should verify ownership)
        req.checkOwnership = true;
        return next();
      }
    }
    
    return res.status(403).json({
      success: false,
      message: `Access denied: ${action} permission required for ${resource}`
    });
  };
};

/**
 * Middleware to check if user can update work order status
 * Operators can only update their own assigned work orders
 * Supervisors must complete inspection before marking as completed
 * Admin can complete without inspection (override)
 */
const canUpdateWorkOrderStatus = async (req, res, next) => {
  const role = req.user?.role;
  const userId = req.user?.id;
  const workOrderId = req.params.id;
  const newStatus = req.body.status;
  
  const { WorkOrder } = require('../models');
  const workOrder = await WorkOrder.findById(workOrderId);
  
  if (!workOrder) {
    return res.status(404).json({
      success: false,
      message: 'Work order not found'
    });
  }
  
  // Admin can update any work order (no inspection required - override)
  if (role === 'admin') {
    return next();
  }
  
  // Check if trying to mark as completed/closed - require inspection for supervisor and operator
  if (newStatus === 'completed' || newStatus === 'closed') {
    const hasReadings = await WorkOrder.hasInspectionReadings(workOrderId);
    if (!hasReadings) {
      return res.status(400).json({
        success: false,
        message: 'Inspection must be completed before marking work order as complete'
      });
    }
  }
  
  // Supervisor can update any work order (after inspection check)
  if (role === 'supervisor') {
    return next();
  }
  
  // Operator can only update their own work orders
  if (role === 'operator') {
    if (workOrder.assigned_to !== userId) {
      return res.status(403).json({
        success: false,
        message: 'You can only update work orders assigned to you'
      });
    }
    
    return next();
  }
  
  return res.status(403).json({
    success: false,
    message: 'Access denied'
  });
};

/**
 * Middleware to check if user can add notes to work order
 */
const canAddWorkOrderNote = async (req, res, next) => {
  const role = req.user?.role;
  const userId = req.user?.id;
  const workOrderId = req.params.id;
  
  // Admin and supervisor can add notes to any work order
  if (role === 'admin' || role === 'supervisor') {
    return next();
  }
  
  // Operator can only add notes to their own work orders
  if (role === 'operator') {
    const { WorkOrder } = require('../models');
    const workOrder = await WorkOrder.findById(workOrderId);
    
    if (!workOrder) {
      return res.status(404).json({
        success: false,
        message: 'Work order not found'
      });
    }
    
    if (workOrder.assigned_to !== userId) {
      return res.status(403).json({
        success: false,
        message: 'You can only add notes to work orders assigned to you'
      });
    }
    
    return next();
  }
  
  return res.status(403).json({
    success: false,
    message: 'Access denied'
  });
};

/**
 * Middleware to check if user can submit inspection readings
 * Admins CANNOT perform inspections - they can only manage work orders
 */
const canSubmitInspection = async (req, res, next) => {
  const role = req.user?.role;
  const userId = req.user?.id;
  const workOrderId = req.params.workOrderId;
  
  // Admin cannot perform inspections - they can only view/manage work orders
  if (role === 'admin') {
    return res.status(403).json({
      success: false,
      message: 'Admin users cannot perform inspections. Please re-assign this work order to a technician or supervisor.'
    });
  }
  
  // Supervisor can submit for any work order
  if (role === 'supervisor') {
    return next();
  }
  
  // Operator can only submit for their own work orders
  if (role === 'operator') {
    const { WorkOrder } = require('../models');
    const workOrder = await WorkOrder.findById(workOrderId);
    
    if (!workOrder) {
      return res.status(404).json({
        success: false,
        message: 'Work order not found'
      });
    }
    
    if (workOrder.assigned_to !== userId) {
      return res.status(403).json({
        success: false,
        message: 'You can only submit inspections for work orders assigned to you'
      });
    }
    
    // Check work order status
    if (workOrder.status === 'completed' || workOrder.status === 'closed') {
      return res.status(400).json({
        success: false,
        message: 'Cannot submit inspection for completed work order'
      });
    }
    
    return next();
  }
  
  return res.status(403).json({
    success: false,
    message: 'Access denied'
  });
};

/**
 * Get user permissions for frontend
 */
const getUserPermissions = (req, res) => {
  const role = req.user?.role;
  
  if (!role) {
    return res.status(401).json({
      success: false,
      message: 'Authentication required'
    });
  }
  
  const { getRolePermissions } = require('../config/permissions');
  const permissions = getRolePermissions(role);
  
  res.json({
    success: true,
    data: {
      role,
      permissions
    }
  });
};

/**
 * Middleware to check if user can assign/reassign work orders
 * Supervisors can only assign to users in their own facility
 * Admins can assign to any user
 */
const canAssignWorkOrder = async (req, res, next) => {
  const role = req.user?.role;
  const userId = req.user?.id;
  const userFacilityId = req.user?.facility_id;
  const { assigned_to } = req.body;
  
  // Admin can assign to anyone
  if (role === 'admin') {
    return next();
  }
  
  // Supervisor can only assign to users in their facility
  if (role === 'supervisor') {
    if (!userFacilityId) {
      return res.status(403).json({
        success: false,
        message: 'Supervisor must be assigned to a facility'
      });
    }
    
    // If no assigned_to specified, allow (might be unassigning)
    if (!assigned_to) {
      return next();
    }
    
    // Check if target user is in the same facility
    const { User } = require('../models');
    const targetUser = await User.findById(assigned_to);
    
    if (!targetUser) {
      return res.status(400).json({
        success: false,
        message: 'Target user not found'
      });
    }
    
    if (!targetUser.is_active) {
      return res.status(400).json({
        success: false,
        message: 'Cannot assign to inactive user'
      });
    }
    
    if (targetUser.facility_id !== userFacilityId) {
      return res.status(403).json({
        success: false,
        message: 'Can only assign to users in your facility'
      });
    }
    
    return next();
  }
  
  // Operators cannot assign work orders
  return res.status(403).json({
    success: false,
    message: 'Access denied: assignment permission required'
  });
};

/**
 * Middleware to check if supervisor can access work order in their facility
 */
const canAccessFacilityWorkOrder = async (req, res, next) => {
  const role = req.user?.role;
  const userFacilityId = req.user?.facility_id;
  const workOrderId = req.params.id;
  
  // Admin can access any work order
  if (role === 'admin') {
    return next();
  }
  
  // Supervisor can only access work orders in their facility
  if (role === 'supervisor') {
    if (!userFacilityId) {
      return res.status(403).json({
        success: false,
        message: 'Supervisor must be assigned to a facility'
      });
    }
    
    const { WorkOrder } = require('../models');
    const belongs = await WorkOrder.belongsToFacility(workOrderId, userFacilityId);
    
    if (!belongs) {
      return res.status(403).json({
        success: false,
        message: 'Work order not found in your facility'
      });
    }
    
    return next();
  }
  
  // For operators, let other middleware handle it
  return next();
};

/**
 * Middleware to check if user can create work order/schedule in their facility
 * Ensures supervisors can only create for equipment in their facility
 */
const canCreateInFacility = async (req, res, next) => {
  const role = req.user?.role;
  const userFacilityId = req.user?.facility_id;
  const { equipment_id } = req.body;
  
  // Admin can create for any equipment
  if (role === 'admin') {
    return next();
  }
  
  // Supervisor can only create for equipment in their facility
  if (role === 'supervisor') {
    if (!userFacilityId) {
      return res.status(403).json({
        success: false,
        message: 'Supervisor must be assigned to a facility'
      });
    }
    
    if (!equipment_id) {
      return res.status(400).json({
        success: false,
        message: 'Equipment ID is required'
      });
    }
    
    const { Equipment } = require('../models');
    const belongs = await Equipment.belongsToFacility(equipment_id, userFacilityId);
    
    if (!belongs) {
      return res.status(403).json({
        success: false,
        message: 'Equipment not found in your facility'
      });
    }
    
    return next();
  }
  
  // Operators cannot create work orders or schedules
  return res.status(403).json({
    success: false,
    message: 'Access denied: creation permission required'
  });
};

/**
 * Middleware to check if supervisor can manage schedule in their facility
 */
const canManageSchedule = async (req, res, next) => {
  const role = req.user?.role;
  const userFacilityId = req.user?.facility_id;
  const scheduleId = req.params.id;
  
  // Admin can manage any schedule
  if (role === 'admin') {
    return next();
  }
  
  // Supervisor can only manage schedules in their facility
  if (role === 'supervisor') {
    if (!userFacilityId) {
      return res.status(403).json({
        success: false,
        message: 'Supervisor must be assigned to a facility'
      });
    }
    
    const { Schedule } = require('../models');
    const belongs = await Schedule.belongsToFacility(scheduleId, userFacilityId);
    
    if (!belongs) {
      return res.status(403).json({
        success: false,
        message: 'Schedule not found in your facility'
      });
    }
    
    return next();
  }
  
  // Operators cannot manage schedules
  return res.status(403).json({
    success: false,
    message: 'Access denied'
  });
};

/**
 * Middleware to check if supervisor can create user in their facility
 */
const canCreateUser = async (req, res, next) => {
  const role = req.user?.role;
  const userFacilityId = req.user?.facility_id;
  const isOrgAdmin = req.user?.is_organization_admin;
  const { facility_id, role: newUserRole } = req.body;
  
  console.log('[canCreateUser] User role:', role, 'Facility:', userFacilityId, 'IsOrgAdmin:', isOrgAdmin);
  console.log('[canCreateUser] Request body:', { facility_id, newUserRole });
  
  // Admin can create users, but NOT other admins (prevents privilege escalation)
  // Only organization admins can create other admins within their organization
  if (role === 'admin') {
    // Check if trying to create an admin
    if (newUserRole === 'admin') {
      // Only organization admins can create other admins
      if (!isOrgAdmin) {
        return res.status(403).json({
          success: false,
          message: 'Only organization administrators can create admin accounts'
        });
      }
      
      // Limit number of admins per organization (optional safety measure)
      const { User } = require('../models');
      const organizationId = req.user.organization_id;
      const adminCount = await User.countByOrganization(organizationId, { role: 'admin' });
      
      if (adminCount >= 3) {
        return res.status(403).json({
          success: false,
          message: 'Maximum number of admin accounts (3) reached for this organization'
        });
      }
    }
    
    return next();
  }
  
  // Supervisor can only create users in their facility
  if (role === 'supervisor') {
    if (!userFacilityId) {
      return res.status(403).json({
        success: false,
        message: 'Supervisor must be assigned to a facility'
      });
    }
    
    // Supervisor can only create operators (not other supervisors or admins)
    if (newUserRole && newUserRole !== 'operator') {
      return res.status(403).json({
        success: false,
        message: 'Can only create operator users'
      });
    }
    
    // If facility_id is provided, it must match supervisor's facility
    if (facility_id && parseInt(facility_id) !== userFacilityId) {
      return res.status(403).json({
        success: false,
        message: 'Can only create users in your facility'
      });
    }
    
    // Auto-assign supervisor's facility if not provided
    if (!facility_id) {
      req.body.facility_id = userFacilityId;
      console.log('[canCreateUser] Auto-assigned facility:', userFacilityId);
    }
    
    return next();
  }
  
  // Operators cannot create users
  return res.status(403).json({
    success: false,
    message: 'Access denied'
  });
};

/**
 * Middleware to check if supervisor can view/manage a specific user in their facility
 */
const canManageUser = async (req, res, next) => {
  const role = req.user?.role;
  const userFacilityId = req.user?.facility_id;
  const targetUserId = req.params.id;
  
  // Admin can manage any user
  if (role === 'admin') {
    return next();
  }
  
  // Supervisor can only manage users in their facility
  if (role === 'supervisor') {
    if (!userFacilityId) {
      return res.status(403).json({
        success: false,
        message: 'Supervisor must be assigned to a facility'
      });
    }
    
    // Supervisors can view their own profile
    if (parseInt(targetUserId) === req.user.id) {
      return next();
    }
    
    const { User } = require('../models');
    const targetUser = await User.findById(targetUserId);
    
    if (!targetUser) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }
    
    if (targetUser.facility_id !== userFacilityId) {
      return res.status(403).json({
        success: false,
        message: 'User not found in your facility'
      });
    }
    
    return next();
  }
  
  // For operators viewing own profile
  return next();
};

/**
 * ATM-001-SEC-LEGACY-01-R2: authorization for writing a single user record.
 *
 * `PUT /api/users/:id` was guarded only by the legacy `canManageUser` above,
 * which admits every operator with no ownership check whatsoever (any record, in
 * any tenant) and admits an administrator with no organization check. The
 * handler then applies `User.update(id, ...)`, whose only predicate is
 * `WHERE id = ?`, so the caller's organization was never consulted: an operator
 * of one organization could set a foreign-tenant user's `password_hash` and log
 * in as that user.
 *
 * This guard applies the approved `USERS.UPDATE` contract
 * (src/config/permissions.js: admin 'all', supervisor 'own', operator 'own')
 * to the target record, and is paired on the route with
 * `requirePermission('USERS', 'UPDATE')`. It is deliberately shaped like the
 * `canViewUser` (PR #85) and `canDeleteUser` (PR #87) guards so the three
 * reconcile as one users lane:
 *
 *   - only a plain positive integer inside the PostgreSQL INTEGER range is an
 *     identifier; every other form collapses into the same 404 before any
 *     lookup, so malformed input never reaches the database and cannot be told
 *     apart from an absent record;
 *   - an operator may only write its own record ('own'); no operator may write
 *     a colleague, in its own facility or anywhere else;
 *   - a non-self target must share the caller's organization, and a missing
 *     organization on either side fails closed, so administrator (or
 *     supervisor) role is not a cross-tenant grant;
 *   - the supervisor facility boundary from `canManageUser` is preserved
 *     (same tenant only), and a supervisor with no facility is denied from the
 *     caller's own state before the lookup, so the denial cannot distinguish an
 *     existing record from an absent one;
 *   - every out-of-scope target collapses into the identical 404 body, so the
 *     endpoint is not an existence oracle.
 *
 * The record is resolved once and handed to the handler as `req.targetUser`,
 * so the handler authorizes and writes the same row.
 */
const canUpdateUser = async (req, res, next) => {
  const notFound = () => res.status(404).json({
    success: false,
    message: 'User not found'
  });

  const role = req.user?.role;

  if (!role) {
    return res.status(401).json({
      success: false,
      message: 'Authentication required'
    });
  }

  const rawUserId = String(req.params.id ?? '');
  if (!/^\d+$/.test(rawUserId)) {
    return notFound();
  }
  const targetUserId = Number(rawUserId);
  if (!Number.isSafeInteger(targetUserId) || targetUserId < 1 || targetUserId > 2147483647) {
    return notFound();
  }

  // `req.params.id` is always a string while `req.user.id` is whatever the
  // adapter returned, so compare numerically rather than relying on both being
  // the same JS type.
  const isSelf = Number(req.user.id) === targetUserId;

  // A supervisor with no facility has no managed-user scope at all. Deciding
  // this from the caller's own state BEFORE the lookup means the denial is
  // byte-identical for every non-self identifier.
  if (role === 'supervisor' && !isSelf && !req.user.facility_id) {
    return res.status(403).json({
      success: false,
      message: 'Supervisor must be assigned to a facility'
    });
  }

  const { User } = require('../models');
  const targetUser = await User.findById(targetUserId);

  if (!targetUser) {
    return notFound();
  }

  // Operator: `USERS.UPDATE` is 'own' - the only record an operator may write
  // is its own. A colleague target is refused exactly like a foreign one.
  if (role === 'operator') {
    if (!isSelf) {
      return notFound();
    }

    req.targetUser = targetUser;
    return next();
  }

  const sameOrganization = targetUser.organization_id != null
    && req.user.organization_id != null
    && targetUser.organization_id === req.user.organization_id;

  // Fail closed on a foreign tenant, and on either side missing an organization.
  if (!isSelf && !sameOrganization) {
    return notFound();
  }

  if (role === 'admin' || isSelf) {
    req.targetUser = targetUser;
    return next();
  }

  // Supervisor keeps the legacy facility boundary, now bounded to its tenant.
  if (role === 'supervisor') {
    if (targetUser.facility_id !== req.user.facility_id) {
      return notFound();
    }

    req.targetUser = targetUser;
    return next();
  }

  return res.status(403).json({
    success: false,
    message: 'Access denied'
  });
};

/**
 * Middleware to filter reports by facility for supervisors and operators
 * Admins can view all facilities
 */
const filterReportsByFacility = async (req, res, next) => {
  const role = req.user?.role;
  const userFacilityId = req.user?.facility_id;
  
  console.log(`[RBAC] filterReportsByFacility - Role: ${role}, User Facility: ${userFacilityId}`);
  
  // Admin can view all facilities - no filtering needed
  if (role === 'admin') {
    console.log('[RBAC] Admin - no facility filter applied');
    return next();
  }
  
  // Supervisor and Operator can only view their own facility's reports
  if (role === 'supervisor' || role === 'operator') {
    if (!userFacilityId) {
      console.log('[RBAC] No facility assigned - access denied');
      return res.status(403).json({
        success: false,
        message: 'You must be assigned to a facility to view reports'
      });
    }
    
    // Override any facility_id in query to restrict to user's facility
    console.log(`[RBAC] Applying facility filter: ${userFacilityId}`);
    req.query.facility_id = userFacilityId.toString();
    
    return next();
  }
  
  return next();
};

/**
 * Middleware to enforce facility-based filtering for equipment
 * Admin sees all, Supervisor sees only their facility's equipment
 */
const filterEquipmentByFacility = async (req, res, next) => {
  const role = req.user?.role;
  const userFacilityId = req.user?.facility_id;
  
  // Admin can see all equipment - no filtering needed
  if (role === 'admin') {
    return next();
  }
  
  // Supervisor can only see equipment in their facility
  if (role === 'supervisor') {
    if (!userFacilityId) {
      return res.status(403).json({
        success: false,
        message: 'Supervisor must be assigned to a facility to view equipment'
      });
    }
    
    // Override any facility_id in query to restrict to supervisor's facility
    req.query.facility_id = userFacilityId.toString();
    return next();
  }
  
  // Operator can only see equipment in their facility (if assigned)
  if (role === 'operator') {
    if (!userFacilityId) {
      return res.status(403).json({
        success: false,
        message: 'You must be assigned to a facility to view equipment'
      });
    }
    
    req.query.facility_id = userFacilityId.toString();
    return next();
  }
  
  return next();
};

/**
 * Middleware to enforce facility-based filtering for facilities list
 * Admin sees all, Supervisor/Operator sees only their facility
 */
const filterFacilitiesByAccess = async (req, res, next) => {
  const role = req.user?.role;
  const userFacilityId = req.user?.facility_id;
  
  // Admin can see all facilities - no filtering needed
  if (role === 'admin') {
    return next();
  }
  
  // Supervisor and Operator can only see their assigned facility
  if (role === 'supervisor' || role === 'operator') {
    if (!userFacilityId) {
      return res.status(403).json({
        success: false,
        message: 'You must be assigned to a facility'
      });
    }
    
    // Add filter to only show their facility
    req.query._facilityFilter = userFacilityId;
    return next();
  }
  
  return next();
};

/**
 * Middleware to filter work orders by role
 * Admin sees all in org, Supervisor sees facility's work orders, Operator sees only their assigned
 */
const filterWorkOrdersByRole = async (req, res, next) => {
  const role = req.user?.role;
  const userId = req.user?.id;
  const userFacilityId = req.user?.facility_id;
  
  // Admin can see all work orders - no additional filtering
  if (role === 'admin') {
    return next();
  }
  
  // Supervisor can only see work orders in their facility
  if (role === 'supervisor') {
    if (!userFacilityId) {
      return res.status(403).json({
        success: false,
        message: 'Supervisor must be assigned to a facility to view work orders'
      });
    }
    
    // Get equipment IDs in supervisor's facility and filter work orders
    req.query._supervisorFacilityId = userFacilityId;
    return next();
  }
  
  // Operator can only see their own assigned work orders
  if (role === 'operator') {
    req.query.assigned_to = userId.toString();
    return next();
  }
  
  return next();
};

module.exports = {
  requirePermission,
  canUpdateWorkOrderStatus,
  canAddWorkOrderNote,
  canSubmitInspection,
  canAssignWorkOrder,
  canAccessFacilityWorkOrder,
  canCreateInFacility,
  canManageSchedule,
  canCreateUser,
  canManageUser,
  canUpdateUser,
  filterReportsByFacility,
  filterEquipmentByFacility,
  filterFacilitiesByAccess,
  filterWorkOrdersByRole,
  getUserPermissions
};

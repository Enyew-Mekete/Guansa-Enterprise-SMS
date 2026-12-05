import type {
  AlertNotification,
  ModuleKey,
  ModulePermissions,
  RolePermissions,
} from '../types/index.ts';

export const ALERT_FILTER_OPTIONS: Array<{
  id: AlertNotification['type'];
  label: string;
}> = [
  {id: 'LOW_STOCK', label: 'Low Stock'},
  {id: 'OUT_OF_STOCK', label: 'Out of Stock'},
  {id: 'REORDER_TRIGGER', label: 'Auto Reorder'},
  {id: 'NEAR_EXPIRY', label: 'Near Expiry'},
  {id: 'HIGH_STOCK_EXPIRY_WARNING', label: 'High-Qty Pre-Expiry'},
  {id: 'MANUAL_OVERRIDE_PRODUCTION', label: 'Manual Override Prep'},
  {id: 'VARIANCE_LOSS', label: 'Variance Loss'},
  {id: 'FAILED_LOGIN', label: 'Failed Logins'},
  {id: 'PASSWORD_EXPIRY', label: 'Password Expiry'},
];

export function isAlertVisibleForPermissions(
  alertType: AlertNotification['type'],
  perms?: RolePermissions | null
): boolean {
  if (!perms) return false;
  const mods = perms.modules;
  const special = perms.special;

  switch (alertType) {
    case 'FAILED_LOGIN':
    case 'PASSWORD_EXPIRY':
      return Boolean(
        mods?.users?.view || special?.manageUsers || special?.resetPassword
      );
    case 'VARIANCE_LOSS':
      return Boolean(
        mods?.requisitions?.view ||
          mods?.reports?.view ||
          special?.viewAllStockAllocations
      );
    case 'MANUAL_OVERRIDE_PRODUCTION':
      return Boolean(
        mods?.recipes?.view ||
          mods?.inventory?.view ||
          mods?.alerts?.update
      );
    case 'LOW_STOCK':
    case 'OUT_OF_STOCK':
    case 'REORDER_TRIGGER':
    case 'NEAR_EXPIRY':
    case 'HIGH_STOCK_EXPIRY_WARNING':
      return Boolean(
        mods?.inventory?.view ||
          mods?.products?.view ||
          mods?.purchases?.view ||
          mods?.alerts?.update
      );
    default:
      return true;
  }
}

export function isAlertVisibleForHooks(
  alertType: AlertNotification['type'],
  can: (mod: ModuleKey, act: keyof ModulePermissions) => boolean,
  canSpecial: (key: 'resetPassword' | 'manageUsers' | 'manualRecipeOverride' | 'viewAllStockAllocations' | 'manageApprovedRequisitions') => boolean
): boolean {
  switch (alertType) {
    case 'FAILED_LOGIN':
    case 'PASSWORD_EXPIRY':
      return Boolean(
        can('users', 'view') || canSpecial('manageUsers') || canSpecial('resetPassword')
      );
    case 'VARIANCE_LOSS':
      return Boolean(
        can('requisitions', 'view') ||
          can('reports', 'view') ||
          canSpecial('viewAllStockAllocations')
      );
    case 'MANUAL_OVERRIDE_PRODUCTION':
      return Boolean(
        can('recipes', 'view') ||
          can('inventory', 'view') ||
          can('alerts', 'update')
      );
    case 'LOW_STOCK':
    case 'OUT_OF_STOCK':
    case 'REORDER_TRIGGER':
    case 'NEAR_EXPIRY':
    case 'HIGH_STOCK_EXPIRY_WARNING':
      return Boolean(
        can('inventory', 'view') ||
          can('products', 'view') ||
          can('purchases', 'view') ||
          can('alerts', 'update')
      );
    default:
      return true;
  }
}


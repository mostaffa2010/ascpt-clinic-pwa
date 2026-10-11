import type { UserProfileDto } from '../schemas/userProfileSchemas';
import type { UserRole, Permission } from './permissions';

/**
 * Normalized application-level UserProfile model with resolved permissions
 */
export interface UserProfile extends Omit<UserProfileDto, 'role'> {
  role: UserRole;
  permissions: Permission[];
}

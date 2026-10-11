import type { UserProfileDto } from '../schemas/userProfileSchemas';
import type { Permission } from './permissions';

/**
 * Normalized application-level UserProfile model with resolved permissions
 */
export interface UserProfile extends UserProfileDto {
  permissions: Permission[];
}

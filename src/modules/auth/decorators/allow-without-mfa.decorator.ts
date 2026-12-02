import { SetMetadata } from '@nestjs/common';

export const ALLOW_WITHOUT_MFA_KEY = 'allowWithoutMfa';

/**
 * Lets a session without two-step sign-in use the route even when the
 * organisation requires it: what someone needs to set it up (who am I,
 * sign out, change password, two-step setup, passkey registration).
 */
export const AllowWithoutMfa = () => SetMetadata(ALLOW_WITHOUT_MFA_KEY, true);

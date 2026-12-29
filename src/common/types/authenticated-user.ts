export interface BranchSummary {
  id: string;
  code: string;
  name: string;
}

/** The signed-in user as login responses, guards and handlers see it. */
export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  phone?: string | null;
  /** The one super admin: passes every permission check, works in every branch. */
  isSuperAdmin: boolean;
  /** Null for the super admin, who has no role. */
  role: {
    id: string;
    name: string;
  } | null;
  /**
   * Permission names granted by the user's role. For the super admin, every
   * permission in the catalog, so clients can show every screen.
   */
  permissions: string[];
  /** Active branches the user is assigned to. */
  branches: BranchSummary[];
  /** A sandbox API client: every change is refused. */
  readOnly?: true;
}

/** What the JWT strategy puts on `request.user`. */
export interface RequestUser extends AuthenticatedUser {
  /** The login session the access token belongs to. */
  sessionId: string;
  /** The session passed two-step sign-in (code after the password, or a passkey). */
  mfa: boolean;
}

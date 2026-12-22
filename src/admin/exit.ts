/**
 * Leave the admin area and go back to the app.
 *
 * Only the ADMIN session is ended here (the server-side admin session plus the token kept in
 * sessionStorage). The person's WAYTELGRM account session is never touched, so they stay signed in
 * and their chats are exactly as they left them.
 *
 * Order matters: we navigate first and clear the local admin token afterwards, so the admin
 * login screen never flashes between "Exit" and the app. If the server call or the in-app
 * navigation fails, the user still ends up in the app with the admin session dropped.
 */
export async function exitAdminToApp(deps: {
  logoutAdmin: () => Promise<unknown>
  goHome: () => Promise<unknown>
  endSession: () => void
  /** Last resort when router navigation fails: a full load of "/". The app session survives a reload. */
  hardHome?: () => void
}): Promise<void> {
  try {
    await deps.logoutAdmin()
  } catch {
    /* the admin session expires on its own; the local token is dropped below either way */
  }
  try {
    await deps.goHome()
  } catch {
    deps.hardHome?.()
  } finally {
    deps.endSession()
  }
}

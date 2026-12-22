/**
 * Keep the selected admin tab in the address (#tab) WITHOUT adding a history entry per tab.
 *
 * Assigning `location.hash` pushes a new entry every time, so after a few tab changes the Back
 * button walks through old tabs, and after "Exit admin" it lands on /admin again (the admin login
 * screen). Replacing the entry keeps the admin area to a single history entry, which "Exit admin"
 * then replaces with the app, so Back never returns to it.
 */
export function replaceTabHash(navigate: (opts: { hash: string; replace: true }) => unknown, tab: string) {
  return navigate({ hash: tab, replace: true })
}

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import {
  RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter, useNavigate,
} from '@tanstack/react-router'
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { exitAdminToApp } from './exit'

afterEach(cleanup)

describe('exitAdminToApp (unit)', () => {
  it('ends the admin session, goes home, then drops the local token — in that order', async () => {
    const calls: string[] = []
    await exitAdminToApp({
      logoutAdmin: async () => { calls.push('logoutAdmin') },
      goHome: async () => { calls.push('goHome') },
      endSession: () => { calls.push('endSession') },
    })
    expect(calls).toEqual(['logoutAdmin', 'goHome', 'endSession'])
  })

  it('still goes home and drops the token when the server logout fails', async () => {
    const goHome = vi.fn().mockResolvedValue(undefined)
    const endSession = vi.fn()
    await exitAdminToApp({ logoutAdmin: () => Promise.reject(new Error('offline')), goHome, endSession })
    expect(goHome).toHaveBeenCalledTimes(1)
    expect(endSession).toHaveBeenCalledTimes(1)
  })

  it('falls back to a full load of "/" when in-app navigation fails, and still drops the token', async () => {
    const hardHome = vi.fn()
    const endSession = vi.fn()
    await exitAdminToApp({
      logoutAdmin: async () => {},
      goHome: () => Promise.reject(new Error('router failed')),
      endSession,
      hardHome,
    })
    expect(hardHome).toHaveBeenCalledTimes(1)
    expect(endSession).toHaveBeenCalledTimes(1)
  })
})

describe('exit with a real router (memory history)', () => {
  function setup(entries: string[], index: number) {
    const logoutAdmin = vi.fn().mockResolvedValue({ ok: true })
    const endSession = vi.fn()
    const root = createRootRoute()
    const Admin = () => {
      const navigate = useNavigate()
      return (
        <button onClick={() => void exitAdminToApp({
          logoutAdmin: () => logoutAdmin({ adminToken: 'tok' }),
          goHome: () => navigate({ to: '/', replace: true }),
          endSession,
          hardHome: () => { throw new Error('hard redirect must not be needed') },
        })}>
          {'\u0627\u0644\u062e\u0631\u0648\u062c \u0645\u0646 \u0627\u0644\u0625\u062f\u0627\u0631\u0629'}
        </button>
      )
    }
    const home = createRoute({ getParentRoute: () => root, path: '/', component: () => <div>APP-HOME</div> })
    const admin = createRoute({ getParentRoute: () => root, path: '/admin', component: Admin })
    const history = createMemoryHistory({ initialEntries: entries, initialIndex: index })
    const router = createRouter({ routeTree: root.addChildren([home, admin]), history })
    return { router, history, logoutAdmin, endSession }
  }
  const exitLabel = '\u0627\u0644\u062e\u0631\u0648\u062c \u0645\u0646 \u0627\u0644\u0625\u062f\u0627\u0631\u0629'

  it('leaves /admin#tab and lands on the app home "/" with no hash', async () => {
    const { router, logoutAdmin, endSession } = setup(['/', '/admin#users'], 1)
    render(<RouterProvider router={router} />)
    fireEvent.click(await screen.findByRole('button', { name: exitLabel }))
    expect(await screen.findByText('APP-HOME')).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/')
    expect(router.state.location.hash).toBe('')
    expect(logoutAdmin).toHaveBeenCalledWith({ adminToken: 'tok' })
    await waitFor(() => expect(endSession).toHaveBeenCalledTimes(1))
  })

  it('replaces the admin history entry instead of adding one (the admin page is not left "behind" the app)', async () => {
    const { router, history } = setup(['/', '/admin#overview'], 1)
    render(<RouterProvider router={router} />)
    const before = history.length
    fireEvent.click(await screen.findByRole('button', { name: exitLabel }))
    await screen.findByText('APP-HOME')
    expect(history.length).toBe(before)
  })

  it('works when /admin was opened directly (single history entry)', async () => {
    const { router } = setup(['/admin'], 0)
    render(<RouterProvider router={router} />)
    fireEvent.click(await screen.findByRole('button', { name: exitLabel }))
    expect(await screen.findByText('APP-HOME')).toBeInTheDocument()
  })
})

describe('AdminApp.tsx source guards', () => {
  const src = readFileSync('src/admin/AdminApp.tsx', 'utf8')

  it('never signs the person out of their WAYTELGRM account', () => {
    expect(src).not.toMatch(/signOut|useAuthActions|@convex-dev\/auth/)
  })

  it('the exit button uses the shared exit helper and the clear label', () => {
    expect(src).toContain('exitAdminToApp(')
    expect(src).toContain('\u0627\u0644\u062e\u0631\u0648\u062c \u0645\u0646 \u0627\u0644\u0625\u062f\u0627\u0631\u0629')
    expect(src).toContain("navigate({ to: '/', replace: true })")
  })
})

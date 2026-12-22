import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter, useNavigate } from '@tanstack/react-router'
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { exitAdminToApp } from './exit'
import { replaceTabHash } from './tab-history'

afterEach(cleanup)

function setup(entries: string[], index: number) {
  const endSession = vi.fn()
  const root = createRootRoute()
  const Admin = () => {
    const navigate = useNavigate()
    return (
      <div>
        {['overview', 'users', 'roles'].map((t) => (
          <button key={t} onClick={() => void replaceTabHash((o) => navigate(o), t)}>{'tab-' + t}</button>
        ))}
        <button onClick={() => void exitAdminToApp({ logoutAdmin: async () => {}, goHome: () => navigate({ to: '/', replace: true }), endSession })}>exit</button>
      </div>
    )
  }
  const home = createRoute({ getParentRoute: () => root, path: '/', component: () => <div>APP-HOME</div> })
  const admin = createRoute({ getParentRoute: () => root, path: '/admin', component: Admin })
  const history = createMemoryHistory({ initialEntries: entries, initialIndex: index })
  const router = createRouter({ routeTree: root.addChildren([home, admin]), history })
  return { router, history, endSession }
}

describe('admin tabs and the Back button', () => {
  it('switching tabs updates the #hash but adds no history entries', async () => {
    const { router, history } = setup(['/', '/admin'], 1)
    render(<RouterProvider router={router} />)
    const before = history.length
    for (const t of ['users', 'roles', 'overview', 'users']) {
      fireEvent.click(await screen.findByText('tab-' + t))
      await waitFor(() => expect(router.state.location.hash).toBe(t))
    }
    expect(history.length).toBe(before)
    expect(router.state.location.pathname).toBe('/admin')
  })

  it('after changing tabs and exiting, Back goes to the page before the admin and never to /admin', async () => {
    const { router, history } = setup(['/', '/admin'], 1)
    render(<RouterProvider router={router} />)
    fireEvent.click(await screen.findByText('tab-users'))
    await waitFor(() => expect(router.state.location.hash).toBe('users'))
    fireEvent.click(await screen.findByText('tab-roles'))
    await waitFor(() => expect(router.state.location.hash).toBe('roles'))
    fireEvent.click(screen.getByText('exit'))
    expect(await screen.findByText('APP-HOME')).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/')
    history.back()
    await waitFor(() => expect(router.state.location.pathname).toBe('/'))
    expect(history.length).toBe(2)
    expect(router.state.location.pathname).not.toBe('/admin')
  })

  it('Back from inside the admin leaves it directly, without stepping through earlier tabs', async () => {
    const { router, history } = setup(['/', '/admin'], 1)
    render(<RouterProvider router={router} />)
    fireEvent.click(await screen.findByText('tab-users'))
    fireEvent.click(await screen.findByText('tab-roles'))
    await waitFor(() => expect(router.state.location.hash).toBe('roles'))
    history.back()
    await waitFor(() => expect(router.state.location.pathname).toBe('/'))
  })
})

describe('AdminApp.tsx source guards', () => {
  const src = readFileSync('src/admin/AdminApp.tsx', 'utf8')
  it('no longer assigns location.hash (which pushes a history entry per tab)', () => {
    expect(src).not.toMatch(/location\.hash\s*=[^=]/)
    expect(src).toContain('replaceTabHash(')
  })
})

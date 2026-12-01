import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ResourceManagementPanel from '../ResourceManagementPanel'
import { useOperationalMapData } from '../../../hooks/useOperationalMapData'

jest.mock('../../../hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'viewer-1', role: 'superadmin' } }),
}))

jest.mock('../../../config', () => ({
  API_BASE_URL: 'http://localhost:5000',
}))

jest.mock('../../../hooks/useOperationalMapData', () => ({
  useOperationalMapData: jest.fn(),
}))

const mockOperationalMapData = useOperationalMapData as jest.MockedFunction<typeof useOperationalMapData>
const fetchMock = jest.fn()
const updateClientSiteMock = jest.fn()

const renderPanel = () => render(
  <ResourceManagementPanel
    users={[]}
    onDeleteUser={jest.fn()}
    canManageGuardAccounts
    canDeleteGuardAccounts
    isSupervisorViewer={false}
  />,
)

describe('ResourceManagementPanel resource editing', () => {
  beforeEach(() => {
    fetchMock.mockReset()
    updateClientSiteMock.mockReset()
    updateClientSiteMock.mockResolvedValue(undefined)
    localStorage.setItem('token', 'test-token')
    Object.defineProperty(global, 'fetch', { configurable: true, value: fetchMock })
    mockOperationalMapData.mockReturnValue({
      clientSites: [{
        id: 'site-1',
        name: 'Tagum Operations Center',
        address: 'Pioneer Avenue',
        latitude: 7.4478,
        longitude: 125.8078,
        isActive: true,
      }],
      createClientSite: jest.fn(),
      updateClientSite: updateClientSiteMock,
      deleteClientSite: jest.fn(),
    } as unknown as ReturnType<typeof useOperationalMapData>)
  })

  it('opens an edit dialog and sends the full firearm update payload', async () => {
    fetchMock.mockImplementation(async (url: string, options?: RequestInit) => {
      if (url.includes('/api/firearm-allocations/summary')) {
        return { ok: true, text: async () => JSON.stringify({ totalFirearms: 110, availableFirearms: 3, activeCustody: 0, custodyReviewFirearms: 99, pendingCustodyReviewFirearms: 99, maintenanceFirearms: 8 }) }
      }
      if (options?.method === 'PUT') return { ok: true, json: async () => ({}) }
      return { ok: true, json: async () => ({ total: 110, page: 1, pageSize: 50, firearms: [{ id: 'firearm-1', serialNumber: 'SN-100', model: 'Armscor', caliber: '9mm', status: 'available', licenseExpiryDate: '2028-06-09' }] }) }
    })
    const user = userEvent.setup()
    renderPanel()

    await user.click(screen.getByRole('tab', { name: 'Firearms' }))
    await within(await screen.findByRole('table')).findByText('SN-100')
    await user.click(within(screen.getByRole('table')).getByRole('button', { name: 'Edit' }))
    expect(screen.getByText('Edit Firearm')).toBeInTheDocument()

    await user.clear(screen.getByLabelText('Serial Number'))
    await user.type(screen.getByLabelText('Serial Number'), 'SN-101')
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      'http://localhost:5000/api/firearms/firearm-1',
      expect.objectContaining({ method: 'PUT', body: expect.stringContaining('SN-101') }),
    ))
  })

  it('uses the API total and loads the next firearm page', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes('/api/firearm-allocations/summary')) {
        return { ok: true, text: async () => JSON.stringify({ totalFirearms: 110, availableFirearms: 3, activeCustody: 0, custodyReviewFirearms: 99, pendingCustodyReviewFirearms: 99, maintenanceFirearms: 8 }) }
      }
      const secondPage = url.includes('page=2')
      return {
        ok: true,
        json: async () => ({
          total: 110,
          page: secondPage ? 2 : 1,
          pageSize: 50,
          firearms: [secondPage
            ? { id: 'firearm-51', serialNumber: 'SN-051', model: 'Armscor', caliber: '9mm', status: 'allocated' }
            : { id: 'firearm-1', serialNumber: 'SN-001', model: 'Armscor', caliber: '9mm', status: 'available' }],
        }),
      }
    })
    const user = userEvent.setup()
    renderPanel()

    await user.click(screen.getByRole('tab', { name: 'Firearms' }))
    await within(await screen.findByRole('table')).findByText('SN-001')
    expect(screen.getByText('110 registered')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Next firearm page' }))
    await within(await screen.findByRole('table')).findByText('SN-051')
    expect(fetchMock).toHaveBeenCalledWith(
      'http://localhost:5000/api/firearms?page=2&page_size=50',
      expect.objectContaining({ headers: expect.anything() }),
    )
  })

  it('opens the client-site editor and uses the existing update hook', async () => {
    const user = userEvent.setup()
    renderPanel()

    await user.click(screen.getByRole('tab', { name: 'Client Sites' }))
    await user.click(within(screen.getByRole('table')).getByRole('button', { name: 'Edit' }))
    expect(screen.getByText('Edit Client Site')).toBeInTheDocument()

    await user.clear(screen.getByLabelText('Site Name'))
    await user.type(screen.getByLabelText('Site Name'), 'Tagum Control Center')
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))

    await waitFor(() => expect(updateClientSiteMock).toHaveBeenCalledWith(
      'site-1',
      expect.objectContaining({ name: 'Tagum Control Center' }),
    ))
  })

  it('opens an edit dialog and sends the vehicle update payload', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      text: async () => JSON.stringify([{ id: 'vehicle-1', license_plate: 'AC-01', plate_number: 'ABC-123', status: 'available' }]),
    })
    const user = userEvent.setup()
    renderPanel()

    await user.click(screen.getByRole('tab', { name: 'Vehicles' }))
    await within(await screen.findByRole('table')).findByText('AC-01')
    await user.click(within(screen.getByRole('table')).getByRole('button', { name: 'Edit' }))
    expect(screen.getByText('Edit Vehicle')).toBeInTheDocument()

    await user.clear(screen.getByLabelText('Plate Number'))
    await user.type(screen.getByLabelText('Plate Number'), 'XYZ-789')
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      'http://localhost:5000/api/armored-cars/vehicle-1',
      expect.objectContaining({ method: 'PUT', body: expect.stringContaining('XYZ-789') }),
    ))
  })
})

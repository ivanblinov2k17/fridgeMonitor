import axios from 'axios';

import { api } from './client';

export async function verifyAdminPassword(password: string): Promise<boolean> {
  try {
    await api.post(
      '/admin/verify',
      {},
      { headers: { 'X-Admin-Password': password } },
    );
    return true;
  } catch (caught) {
    if (axios.isAxiosError(caught) && caught.response?.status === 403) {
      return false;
    }
    throw caught;
  }
}

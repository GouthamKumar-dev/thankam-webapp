export type DashboardEvent = {
  id: string;
  quotationNumber?: string;
  customerName: string;
  customerPhone?: string;
  eventDate: string;
  eventType: string;
  venue?: string;
  guestCount: number;
  grandTotal: number;
  type: 'CONFIRMED' | 'QUOTED' | 'INQUIRY';
  source?: 'ADMIN' | 'CUSTOMER_PORTAL';
};

export const eventStatus: Record<DashboardEvent['type'], string> = {
  CONFIRMED: 'Confirmed',
  QUOTED: 'Quotation',
  INQUIRY: 'Request',
};

export function parseDateKey(value: string) {
  const [year, month, day] = value.split('T')[0].split('-').map(Number);
  return new Date(year, month - 1, day);
}

export function toDateKey(date: Date) {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return date.getFullYear() + '-' + month + '-' + day;
}

export function eventRoute(event: DashboardEvent) {
  const route = event.source === 'CUSTOMER_PORTAL' ? '/admin/customer-requests' : '/admin/quotations';
  const search = new URLSearchParams({ id: event.id });
  return route + '?' + search.toString();
}

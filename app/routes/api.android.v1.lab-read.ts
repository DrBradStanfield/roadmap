import { androidRoute } from '../lib/android-routes.server';

export const action = ({ request }: { request: Request }) => androidRoute(request, 'lab');
export const loader = action;

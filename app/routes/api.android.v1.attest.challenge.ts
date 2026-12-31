import { androidRoute } from '../lib/android-routes.server';

export const action = ({ request }: { request: Request }) => androidRoute(request, 'challenge');
export const loader = action;

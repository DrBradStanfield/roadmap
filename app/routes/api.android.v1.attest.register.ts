import { androidRoute } from '../lib/android-routes.server';

export const action = ({ request }: { request: Request }) => androidRoute(request, 'register');
export const loader = action;

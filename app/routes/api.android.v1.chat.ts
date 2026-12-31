import { androidRoute } from '../lib/android-routes.server';

export const action = ({ request }: { request: Request }) => androidRoute(request, 'chat');
export const loader = action;

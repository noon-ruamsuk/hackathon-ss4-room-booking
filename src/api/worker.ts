// Worker entry: the Hono app + the Durable Object class (wrangler requires the export here).
import { createApp } from './app.ts';

export { BookingStore } from '../store/booking-store.ts';

export default createApp();

import { createClient, type AuthError, type User } from '@supabase/supabase-js';
import type { RoutePreference } from '../../sim/routing/randomWalk';
import type { CityChoice } from '../cityPlanStorage';
import type { TimeOfDay, Traffic, Weather } from '../persistence';
import { AccountError, type AccountBackend, type AccountUser } from './backend';
import type { DriveRecord, NewDrive } from './drives';

/**
 * Accounts and drives on Supabase. Sign-in is Supabase Auth (email and password);
 * drives are rows in the `drives` table from supabase/schema.sql, whose row-level
 * security rules keep each person's drives to themselves.
 */

/** One row of the drives table, as Supabase sends it. */
interface DriveRow {
  id: string;
  started_at: string;
  planned_minutes: number;
  studied_seconds: number;
  distance_km: number;
  completed: boolean;
  city: string;
  time_of_day: string;
  weather: string;
  traffic: string;
  route: string;
}

const COLUMNS =
  'id, started_at, planned_minutes, studied_seconds, distance_km, completed, city, time_of_day, weather, traffic, route';
/** The dashboard shows at most this many recent drives. */
const MAX_DRIVES = 1000;

export function createSupabaseBackend(url: string, anonKey: string): AccountBackend {
  const client = createClient(url, anonKey);

  return {
    kind: 'supabase',

    async getUser() {
      const { data } = await client.auth.getSession();
      return data.session ? toUser(data.session.user) : null;
    },

    onUserChange(listener) {
      const { data } = client.auth.onAuthStateChange((event, session) => {
        // Supabase calls back inside its own lock; reacting later avoids a deadlock.
        setTimeout(
          () => listener(session ? toUser(session.user) : null, event === 'PASSWORD_RECOVERY'),
          0,
        );
      });
      return () => data.subscription.unsubscribe();
    },

    async signUp({ email, password, name }) {
      const { data, error } = await client.auth.signUp({
        email: email.trim(),
        password,
        options: { data: { name: name.trim() } },
      });
      if (error) throw authError(error);
      // No session means the project asks people to confirm their email first.
      if (!data.session || !data.user) return { status: 'checkEmail' };
      return { status: 'signedIn', user: toUser(data.user) };
    },

    async signIn(email, password) {
      const { data, error } = await client.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (error) throw authError(error);
      return toUser(data.user);
    },

    async signOut() {
      const { error } = await client.auth.signOut();
      if (error) throw authError(error);
    },

    async sendPasswordReset(email) {
      const { error } = await client.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: window.location.origin,
      });
      if (error) throw authError(error);
    },

    async updatePassword(password) {
      const { error } = await client.auth.updateUser({ password });
      if (error) throw authError(error);
    },

    async listDrives(userId) {
      const { data, error } = await client
        .from('drives')
        .select(COLUMNS)
        .eq('user_id', userId)
        .order('started_at', { ascending: false })
        .limit(MAX_DRIVES);
      if (error) throw new AccountError("Couldn't load your drives. Try again in a moment.");
      return (data as DriveRow[]).map(fromRow);
    },

    async addDrive(drive, userId) {
      // RLS rejects this insert if the actual authenticated user has changed.
      const { data, error } = await client
        .from('drives')
        .insert({ ...toRow(drive), user_id: userId })
        .select(COLUMNS);
      const row = (data as DriveRow[] | null)?.[0];
      if (error || !row) throw new AccountError("Couldn't save this drive.");
      return fromRow(row);
    },
  };
}

function toUser(user: User): AccountUser {
  const meta = user.user_metadata as { name?: unknown } | undefined;
  const email = user.email ?? '';
  const name = typeof meta?.name === 'string' && meta.name ? meta.name : email.split('@')[0];
  return { id: user.id, email, name: name ?? 'You' };
}

function toRow(drive: NewDrive): Omit<DriveRow, 'id'> {
  return {
    started_at: new Date(drive.startedAt).toISOString(),
    planned_minutes: Math.round(drive.plannedMinutes),
    studied_seconds: Math.round(drive.studiedSeconds),
    distance_km: drive.distanceKm,
    completed: drive.completed,
    city: drive.city,
    time_of_day: drive.timeOfDay,
    weather: drive.weather,
    traffic: drive.traffic,
    route: drive.route,
  };
}

function fromRow(row: DriveRow): DriveRecord {
  return {
    id: row.id,
    startedAt: Date.parse(row.started_at),
    plannedMinutes: row.planned_minutes,
    studiedSeconds: row.studied_seconds,
    distanceKm: row.distance_km,
    completed: row.completed,
    // Stored as text; the dashboard only displays these, so trust what we wrote.
    city: row.city as CityChoice,
    timeOfDay: row.time_of_day as TimeOfDay,
    weather: row.weather as Weather,
    traffic: row.traffic as Traffic,
    route: row.route as RoutePreference,
  };
}

/** Supabase's error codes turned into plain words. */
function authError(error: AuthError): AccountError {
  switch (error.code) {
    case 'invalid_credentials':
      return new AccountError('That email and password don’t match.');
    case 'email_not_confirmed':
      return new AccountError('Confirm your email first: check your inbox for the link.');
    case 'user_already_exists':
    case 'email_exists':
      return new AccountError('There is already an account with that email. Try signing in.');
    case 'weak_password':
      return new AccountError('That password is too easy to guess. Try a longer one.');
    case 'over_request_rate_limit':
    case 'over_email_send_rate_limit':
      return new AccountError('Too many tries. Wait a minute and try again.');
    default:
      return new AccountError(error.message || 'Something went wrong signing in.');
  }
}

/**
 * CSV Export functions
 * @since 2026-03-11
 * @author Michael Townsend <@continuities>
 */

import { eventDayToDate } from '@/utils/datetime';

const escapeForCSV = (value: string): string => {
  if (
    value.startsWith('\t') ||
    value.includes('"') ||
    value.includes(',') ||
    value.includes('\r') ||
    value.includes('\n')
  ) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
};

// https://owasp.org/www-community/attacks/CSV_Injection
// https://georgemauer.net/2017/10/07/csv-injection.html
const preventCSVInjection = (value: string): string => {
  if (
    value.startsWith('=') ||
    value.startsWith('+') ||
    value.startsWith('-') ||
    value.startsWith('@')
  ) {
    return `\t${value}`;
  }
  return value;
};

const volunteerToCSVString = (volunteer: VolunteerInfo): string =>
  `${volunteer.displayName}${volunteer.email ? ` <${volunteer.email}>` : ''}`;

const shiftToCSVRow = (
  event: EventInfo,
  shift: ShiftInfo,
  teamColumn: string,
  ...volunteerColumns: string[]
): string => {
  return [
    eventDayToDate(event.startDate, shift.eventDay).toISOString().split('T')[0],
    escapeForCSV(preventCSVInjection(teamColumn)),
    escapeForCSV(preventCSVInjection(shift.title)),
    shift.startTime,
    shift.durationHours,
    ...volunteerColumns.map((s) => escapeForCSV(preventCSVInjection(s)))
  ].join(',');
};
/**
 * Exports shift data to CSV format
 * @param props.event The event information
 * @param props.teams The teams associated with the event
 * @param props.shifts The shifts for the event
 * @param props.shiftVolunteers A mapping of shift IDs to their assigned volunteers
 * @param props.expandVolunteers When true, export one row per volunteer instead of one row per shift
 * @returns A string in CSV format representing the shift data
 */
export const shiftsToCSV = ({
  event,
  teams,
  shifts,
  shiftVolunteers,
  expandVolunteers = false
}: {
  event: EventInfo;
  teams: TeamInfo[];
  shifts: ShiftInfo[];
  shiftVolunteers: Record<ShiftId, VolunteerInfo[]>;
  expandVolunteers?: boolean;
}): string => {
  const teamNames = teams.reduce<Record<TeamId, string>>((acc, team) => {
    acc[team.id] = team.name;
    return acc;
  }, {});
  const sortedShifts = [...shifts].sort((a, b) => {
    const dayDiff = a.eventDay - b.eventDay;
    if (dayDiff !== 0) {
      return dayDiff;
    }
    return a.startTime.localeCompare(b.startTime);
  });
  return [
    [
      'Date',
      'Team',
      'Shift Title',
      'Start Time',
      'Duration (Hours)',
      ...(expandVolunteers ? ['Volunteer Name', 'Volunteer Email'] : ['Volunteers'])
    ].join(','),
    ...sortedShifts.flatMap((shift) => {
      const volunteers = shiftVolunteers[shift.id] ?? [];
      if (expandVolunteers) {
        if (volunteers.length === 0) {
          return [shiftToCSVRow(event, shift, teamNames[shift.teamId], '', '')];
        }
        return volunteers.map((v) =>
          shiftToCSVRow(event, shift, teamNames[shift.teamId], v.displayName, v.email ?? '')
        );
      } else {
        const volunteerColumn = volunteers.map(volunteerToCSVString).join('\r');
        return [shiftToCSVRow(event, shift, teamNames[shift.teamId], volunteerColumn)];
      }
    })
  ].join('\r\n');
};

/**
 * Exports volunteer data to CSV format
 * @param volunteers A list of VolunteerInfo objects to export
 * @param hours An optional mapping of volunteer IDs to their total hours
 * @returns A string in CSV format representing the volunteer data
 */
export const volunteersToCSV = (
  volunteers: VolunteerInfo[],
  hours?: Record<UserId, number>
): string => {
  const showFullName = volunteers.some((v) => Boolean(v.fullName));
  const showEmail = volunteers.some((v) => Boolean(v.email));
  const headers = ['Chosen Name'];
  if (showFullName) {
    headers.push('Full Name');
  }
  if (showEmail) {
    headers.push('Email');
  }
  if (hours) {
    headers.push('Event Hours');
  }
  return [
    headers.join(','),
    ...volunteers.map((volunteer) => {
      const row = [escapeForCSV(preventCSVInjection(volunteer.displayName))];
      if (showFullName) {
        row.push(escapeForCSV(preventCSVInjection(volunteer.fullName ?? '')));
      }
      if (showEmail) {
        row.push(escapeForCSV(preventCSVInjection(volunteer.email ?? '')));
      }
      if (hours) {
        row.push(hours[volunteer.id]?.toString() ?? '0');
      }
      return row.join(',');
    })
  ].join('\r\n');
};

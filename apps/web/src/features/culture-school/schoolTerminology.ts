import type { AcademicMode } from '@smart-timetable/shared';
import { createContext, createElement, useContext, useMemo, type ReactNode } from 'react';

export interface AcademicTerms {
  mode: AcademicMode;
  unit: string;
  unitPlural: string;
  section: string;
  formatSection: (code: string) => string;
  safeBunks: string;
  batchLabel: string;
  showLabBatches: boolean;
  scheduleTab: string;
  mobileScheduleTab: string;
  campusTab: string;
  routineTitle: string;
  crLabel: string;
  backupCrLabel: string;
  teacherLabel: string;
  attendanceHint: string;
}

const COLLEGE_TERMS: Readonly<AcademicTerms> = Object.freeze({
  mode: 'college',
  unit: 'Lecture',
  unitPlural: 'Lectures',
  section: 'Section',
  formatSection: (code: string) => code,
  safeBunks: 'Safe Bunks',
  batchLabel: 'Lab Batch',
  showLabBatches: true,
  scheduleTab: 'Timetable',
  mobileScheduleTab: 'Schedule',
  campusTab: 'Spaces',
  routineTitle: 'Personal Study & Routine',
  crLabel: 'Class Rep',
  backupCrLabel: 'Backup CR',
  teacherLabel: 'Faculty',
  attendanceHint: 'Official faculty roll-call & safe-bunk math',
});

const SCHOOL_TERMS: Readonly<AcademicTerms> = Object.freeze({
  mode: 'school',
  unit: 'Period',
  unitPlural: 'Periods',
  section: 'Class',
  formatSection: (code: string) =>
    code.toLowerCase().startsWith('class ') ? code : `Class ${code}`,
  safeBunks: 'Attendance Buffer',
  batchLabel: 'Group',
  showLabBatches: false,
  scheduleTab: 'Class Schedule',
  mobileScheduleTab: 'Periods',
  campusTab: 'Class Hub',
  routineTitle: 'Homework & Daily Routine',
  crLabel: 'Class Monitor',
  backupCrLabel: 'Deputy Monitor',
  teacherLabel: 'Class Teacher',
  attendanceHint: 'Official class attendance & daily presence buffer',
});

export function getAcademicTerms(mode: AcademicMode): AcademicTerms {
  return mode === 'school' ? SCHOOL_TERMS : COLLEGE_TERMS;
}

const AcademicModeContext = createContext<AcademicTerms>(COLLEGE_TERMS);

export interface AcademicModeProviderProps {
  mode: AcademicMode;
  children: ReactNode;
}

export function AcademicModeProvider({ mode, children }: AcademicModeProviderProps) {
  const value = useMemo(() => getAcademicTerms(mode), [mode]);
  return createElement(AcademicModeContext.Provider, { value }, children);
}

export function useAcademicTerms(): AcademicTerms {
  return useContext(AcademicModeContext);
}

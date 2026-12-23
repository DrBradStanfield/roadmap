export const sleepWords = { hour: 'hr', minute: 'min', inBed: 'in bed' } as const;

export const bandStack = { current: 0.45, rest: 0.32 } as const;

export const vo2MaxDisplay = {
  key: 'vo2Max', topic: 'fitness', title: 'VO2 max', tint: '#B35C00',
  unit: 'mL/kg/min', spokenUnit: 'millilitres per kilogram per minute', decimals: 1, grouped: false,
} as const;

export const measures = [
  {
    key: 'sleep', topic: 'sleep', title: 'Sleep', tint: '#0E8A86',
    unit: sleepWords.minute, phoneUnit: '', spokenUnit: '', decimals: 0, grouped: false,
  },
  vo2MaxDisplay,
  {
    key: 'restingHeartRate', topic: 'fitness', title: 'Resting Heart Rate', tint: '#A8323E',
    unit: 'bpm', spokenUnit: 'beats per minute', decimals: 0, grouped: false,
  },
  {
    key: 'steps', topic: 'fitness', title: 'Steps', tint: '#D9480F',
    unit: 'steps', spokenUnit: 'steps', decimals: 0, grouped: true,
  },
] as const;

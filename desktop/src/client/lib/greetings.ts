const NAME = 'Mihir';
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/**
 * Pick a greeting that fits the current day and time. Weekdays blend a
 * day-specific greeting with a time-of-day one; weekends favour the day.
 */
export function greetingForNow(now = new Date()): string {
  const day = now.getDay();
  const hour = now.getHours();
  const withName = (text: string) => text.replace('{name}', NAME);

  const generic = [
    'Back at it',
    'Back at it, {name}',
    '{name} returns!',
    'Greetings, whoever you are',
    'Welcome',
    'Welcome, {name}',
    'Hey there',
    'Hey there, {name}',
  ];

  let timePool: string[];
  if (hour < 5 || hour >= 22) {
    timePool = [
      'Hello, night owl',
      "What’s on your mind tonight?",
      "What’s on your mind, {name}?",
      'Evening',
      'Evening, {name}',
      "Let’s chat incognito",
    ];
  } else if (hour < 12) {
    timePool = [
      'Good morning',
      'Good morning, {name}',
      'Coffee and Claude time?',
      'Hi, how are you?',
      'Hi {name}, how are you?',
    ];
  } else if (hour < 17) {
    timePool = [
      'Good afternoon',
      'Good afternoon, {name}',
      'How’s it going?',
      'How’s it going, {name}?',
      'What’s new?',
      'What’s new, {name}?',
    ];
  } else {
    timePool = [
      'Good evening',
      'Good evening, {name}',
      'How was your day?',
      'How was your day, {name}?',
      "What’s on your mind?",
      "What’s on your mind, {name}?",
    ];
  }

  let dayPool: string[] = [];
  if (day === 5) {
    dayPool = [
      'Happy Friday',
      'Happy Friday, {name}',
      'That Friday feeling',
      'That Friday feeling, {name}',
      'Welcome to the weekend',
      'Welcome to the weekend, {name}',
    ];
  } else if (day === 6) {
    dayPool = ['Happy Saturday!', 'Happy Saturday, {name}'];
  } else if (day === 0) {
    dayPool = ['Happy Sunday', 'Happy Sunday, {name}', 'Sunday session?', 'Sunday session, {name}?'];
  } else {
    dayPool = [`Happy ${WEEKDAYS[day]}`, `Happy ${WEEKDAYS[day]}, {name}`];
  }

  const pool = day === 0 || day >= 5 ? [...dayPool] : [...dayPool, ...timePool, ...generic];
  return withName(pool[Math.floor(Math.random() * pool.length)]);
}

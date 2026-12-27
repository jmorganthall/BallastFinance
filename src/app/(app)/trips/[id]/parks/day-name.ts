import { shortDate, weekdayName } from '@/domain'

/** "Sat Jan 2" */
export const dayName = (date: string) => `${weekdayName(date).slice(0, 3)} ${shortDate(date)}`

import { NotificationWeeklyPlanView } from '@/components/weekly-timetable'
export default async function WeeklyPlanNotificationPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  return <NotificationWeeklyPlanView notificationId={(await params).id} />
}

import { NotificationSessionView } from '@/components/timetable'
export default async function SessionNotificationPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  return <NotificationSessionView notificationId={(await params).id} />
}

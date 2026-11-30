import { NotificationMeetingView } from '@/components/notification-meeting'
export default async function MeetingNotificationPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  return <NotificationMeetingView notificationId={id} />
}

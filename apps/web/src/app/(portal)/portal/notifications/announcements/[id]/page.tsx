import { NotificationAnnouncementView } from '@/components/notification-announcement'
export default async function AnnouncementNotificationPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  return <NotificationAnnouncementView notificationId={(await params).id} />
}

import { NotificationRegistrationView } from '@/components/notification-registration'
export default async function RegistrationNotificationPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  return <NotificationRegistrationView notificationId={id} />
}

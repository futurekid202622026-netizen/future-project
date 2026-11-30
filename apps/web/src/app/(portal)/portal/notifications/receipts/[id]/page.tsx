import { NotificationReceiptView } from '@/components/notification-receipt'

export default async function ReceiptPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <NotificationReceiptView notificationId={id} />
}

import { NotificationSubscriptionChange } from '@/components/notification-subscription-change'
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <NotificationSubscriptionChange id={id} />
}

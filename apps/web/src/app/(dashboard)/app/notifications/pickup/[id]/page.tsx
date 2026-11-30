import { NotificationPickup } from '@/components/notification-pickup'
export default async function Page({params}:{params:Promise<{id:string}>}){const{id}=await params;return <NotificationPickup id={id}/>}

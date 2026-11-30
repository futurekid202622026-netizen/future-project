export const CONTACT = {
  phone: '+201062847200',
  phoneDisplay: '0106 284 7200',
  phoneSecondary: '+201558950361',
  phoneSecondaryDisplay: '0155 895 0361',
  whatsapp: '201062847200',
  email: 'hello@futurekid.example.com',
} as const

export function whatsappUrl(number = CONTACT.whatsapp) {
  return `https://wa.me/${number}`
}

export const programImages = [
  {
    slug: 'play-group',
    image:
      'https://images.unsplash.com/photo-1503454537195-1dcabb73ffb9?auto=format&fit=crop&w=800&q=80',
  },
  {
    slug: 'nursery',
    image:
      'https://images.unsplash.com/photo-1587654780291-39c9404d746b?auto=format&fit=crop&w=800&q=80',
  },
  {
    slug: 'kindergarten',
    image:
      'https://images.unsplash.com/photo-1509062522246-3755977927d7?auto=format&fit=crop&w=800&q=80',
  },
] as const

export const activityImages = [
  'https://images.unsplash.com/photo-1516627145497-ae6968895b74?auto=format&fit=crop&w=900&q=80',
  'https://images.unsplash.com/photo-1577896851231-70ef18881754?auto=format&fit=crop&w=900&q=80',
  'https://images.unsplash.com/photo-1596464716127-f2a82984de30?auto=format&fit=crop&w=900&q=80',
] as const

export const scheduleTones = [
  'bg-pastel-blue',
  'bg-pastel-pink',
  'bg-pastel-yellow',
  'bg-pastel-purple',
] as const

export const statsMeta = [
  { value: 100, suffix: '%', tone: 'bg-pastel-pink' },
  { value: 95, suffix: '%', tone: 'bg-pastel-blue' },
  { value: 100, suffix: '%', tone: 'bg-pastel-yellow' },
  { value: 99, suffix: '%', tone: 'bg-pastel-green' },
] as const

export const teacherTones = [
  'bg-pastel-pink',
  'bg-pastel-blue',
  'bg-pastel-yellow',
  'bg-pastel-green',
  'bg-pastel-purple',
  'bg-pastel-pink',
  'bg-pastel-blue',
  'bg-pastel-yellow',
  'bg-pastel-green',
] as const

export const teacherRings = [
  'ring-pastel-pink',
  'ring-pastel-blue',
  'ring-pastel-yellow',
  'ring-pastel-green',
  'ring-pastel-purple',
  'ring-pastel-pink',
  'ring-pastel-blue',
  'ring-pastel-yellow',
  'ring-pastel-green',
] as const

export const testimonialMeta = [
  { tone: 'bg-pastel-pink' },
  { tone: 'bg-pastel-blue' },
  { tone: 'bg-pastel-yellow' },
  { tone: 'bg-pastel-purple' },
] as const

export const blogImages = [
  'https://images.unsplash.com/photo-1588072432836-e10032774350?auto=format&fit=crop&w=800&q=80',
  'https://images.unsplash.com/photo-1564429238817-393bd4286b2d?auto=format&fit=crop&w=800&q=80',
  'https://images.unsplash.com/photo-1490818387583-1baba5e638af?auto=format&fit=crop&w=800&q=80',
] as const

export const featureTones = [
  'bg-pastel-blue',
  'bg-pastel-pink',
  'bg-pastel-yellow',
  'bg-pastel-purple',
] as const

export function nameInitials(name: string) {
  const ignored = new Set(['م', 'م.', 'ms', 'ms.', 'eng', 'eng.', 'و'])
  const parts = name
    .replace(/[/.،,]/g, ' ')
    .split(/\s+/)
    .filter((part) => part && !ignored.has(part.toLowerCase()))

  return parts
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
}

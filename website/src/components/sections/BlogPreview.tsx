import { Link } from 'react-router-dom'
import { motion } from 'framer-motion'
import { ArrowRight, Clock } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { SectionHeading } from '@/components/ui/SectionHeading'
import { blogImages } from '@/lib/data'
import { useI18n } from '@/i18n/I18nProvider'

export function BlogPreview() {
  const { t, locale } = useI18n()

  return (
    <section
      id="blog"
      className="section-padding scroll-mt-20 bg-bg md:scroll-mt-28"
      aria-labelledby="blog-heading"
    >
      <div className="container-page">
        <div className="mb-8 flex flex-col gap-4 sm:mb-10 md:mb-12 md:flex-row md:items-end md:justify-between">
          <SectionHeading
            id="blog-heading"
            eyebrow={t.blog.eyebrow}
            title={t.blog.title}
            description={t.blog.description}
            className="md:max-w-xl"
          />
          <Link
            to="/blog"
            className="inline-flex min-h-11 items-center gap-2 self-start font-display font-semibold text-primary transition-colors hover:text-primary-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 md:self-auto"
          >
            {t.blog.viewAll}
            <ArrowRight
              className={`h-4 w-4 ${locale === 'ar' ? 'rotate-180' : ''}`}
              aria-hidden="true"
            />
          </Link>
        </div>

        <ul className="grid gap-4 sm:gap-6 md:grid-cols-2 xl:grid-cols-3">
          {t.blog.items.map((post, index) => (
            <motion.li
              key={post.slug}
              initial={{ opacity: 0, y: 18 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.25 }}
              transition={{ duration: 0.45, delay: index * 0.07 }}
            >
              <Link
                to={`/blog/${post.slug}`}
                className="group block h-full overflow-hidden rounded-3xl bg-surface shadow-[0_20px_50px_-15px_rgba(27,42,74,0.12)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
              >
                <div className="relative overflow-hidden aspect-[16/10]">
                  <img
                    src={blogImages[index]}
                    alt={post.imageAlt}
                    width={800}
                    height={500}
                    loading="lazy"
                    className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                  />
                  <Badge className="absolute start-3 top-3 bg-surface text-navy shadow-sm sm:start-4 sm:top-4">
                    {post.category}
                  </Badge>
                </div>
                <div className="p-4 sm:p-6">
                  <h3 className="line-clamp-2 text-lg transition-colors group-hover:text-primary sm:text-xl">
                    {post.title}
                  </h3>
                  <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted sm:mt-4">
                    <time>{post.date}</time>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                      {post.readTime}
                    </span>
                  </div>
                </div>
              </Link>
            </motion.li>
          ))}
        </ul>
      </div>
    </section>
  )
}

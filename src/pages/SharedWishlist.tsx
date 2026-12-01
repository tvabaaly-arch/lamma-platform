/* Public wishlist shared by a customer (#/wishlist/<token>). */
import { useParams } from 'react-router-dom'
import { useI18n } from '../lib/i18n'
import { apiMode } from '../lib/api'
import { ProductCard } from '../components/ProductCard'
import { Empty, Button } from '../components/ui'
import { useResource, Loading } from '../components/console'

export default function SharedWishlist() {
  const { token } = useParams()
  const { tx } = useI18n()
  const r = useResource<{ name: string; products: any[] }>(apiMode && token ? `/wishlists/shared/${encodeURIComponent(token)}` : null)
  if (!apiMode) return <div className="py-16"><Empty title={tx('الرابط غير متاح', 'Link unavailable')} action={<Button to="/">{tx('الرئيسية', 'Home')}</Button>} /></div>
  if (r.error) return <div className="py-16"><Empty title={tx('القائمة غير موجودة أو خاصة', 'This list doesn’t exist or is private')} action={<Button to="/shop">{tx('تسوّق', 'Shop')}</Button>} /></div>
  if (!r.data) return <Loading />
  return (
    <div className="mx-auto max-w-[1440px] px-4 pt-8 md:px-8">
      <p className="text-sm text-cocoa">{tx('قائمة أمنيات', 'Wishlist')}</p>
      <h1 className="font-display text-4xl font-semibold text-green">{r.data.name}</h1>
      <div className="mt-8 grid grid-cols-2 gap-x-3 gap-y-9 md:grid-cols-3 md:gap-x-5 lg:grid-cols-4">{r.data.products.map((p, i) => <ProductCard key={p.id} p={p} index={i} />)}</div>
    </div>
  )
}

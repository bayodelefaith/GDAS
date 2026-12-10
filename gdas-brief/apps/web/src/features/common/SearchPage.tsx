import { Link, useNavigate, useSearchParams } from 'react-router';
import { Package, Users } from 'lucide-react';
import { ErrorNote, Loading, NoResults, PageHeader } from '@/components/common/common';
import { Badge } from '@/components/ui/form';
import { useAuth } from '@/lib/auth';
import { label, naira, qty } from '@/lib/format';
import { type Page, useGet } from '@/lib/query';

interface ProductHit {
  id: string;
  sku: string;
  name: string;
  baseUom: string;
  qtyOnHand: string | null;
  sellingPrice: string | null;
}
interface CustomerHit {
  id: string;
  name: string;
  phone: string | null;
  creditStatus: string;
  outstanding: string;
}

/**
 * Results for the search box in the top bar (templates: "Search products, customers…"): products by name, SKU or barcode,
 * and customers by name or phone, each only for people who may see them. Selling prices and quantities only.
 */
export function SearchPage() {
  const [params] = useSearchParams();
  const term = (params.get('q') ?? '').trim();
  const { can } = useAuth();
  const navigate = useNavigate();
  const searchFor = (s: string) => navigate(`/search?q=${encodeURIComponent(s)}`);
  const canProducts = can('read', 'Product');
  const canCustomers = can('read', 'Customer');
  const products = useGet<{ items: ProductHit[] }>(
    '/products/lookup',
    { q: term },
    { enabled: canProducts && term.length >= 2 },
  );
  const customers = useGet<Page<CustomerHit>>(
    '/customers',
    { q: term, pageSize: 10 },
    { enabled: canCustomers && term.length >= 2 },
  );
  return (
    <section className="mx-auto max-w-5xl">
      <PageHeader
        title="Search"
        description={term ? `Results for “${term}”` : 'Type at least two letters.'}
      />
      {term.length >= 2 && (
        <div className="grid items-start gap-4 lg:grid-cols-2">
          {canProducts && (
            <section className="leaf-card p-[18px]" aria-labelledby="search-products">
              <h2 id="search-products" className="card-title mb-2 flex items-center gap-2">
                <Package className="size-4 text-ink-3" aria-hidden /> Products
              </h2>
              {products.isLoading && <Loading />}
              <ErrorNote error={products.error} />
              {products.data?.items.length === 0 && (
                <NoResults
                  term={term}
                  what="products"
                  suggestFrom="products"
                  onSuggest={searchFor}
                />
              )}
              <ul className="grid">
                {products.data?.items.map((p) => (
                  <li key={p.id} className="list-row">
                    <span className="min-w-0 flex-1">
                      <Link
                        to={
                          can('update', 'Product')
                            ? `/catalogue/${p.id}`
                            : `/inventory/products/${p.id}`
                        }
                        className="block font-medium text-brand-text underline-offset-4 hover:underline"
                      >
                        {p.name}
                      </Link>
                      <span className="block text-[11.5px] text-ink-3">
                        {p.sku}
                        {p.qtyOnHand !== null ? ` · ${qty(p.qtyOnHand, p.baseUom)} in stock` : ''}
                      </span>
                    </span>
                    {p.sellingPrice && (
                      <span className="tabular-nums">{naira(p.sellingPrice)}</span>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {canCustomers && (
            <section className="leaf-card p-[18px]" aria-labelledby="search-customers">
              <h2 id="search-customers" className="card-title mb-2 flex items-center gap-2">
                <Users className="size-4 text-ink-3" aria-hidden /> Customers
              </h2>
              {customers.isLoading && <Loading />}
              <ErrorNote error={customers.error} />
              {customers.data?.items.length === 0 && (
                <NoResults
                  term={term}
                  what="customers"
                  suggestFrom="customers"
                  onSuggest={searchFor}
                />
              )}
              <ul className="grid">
                {customers.data?.items.map((c) => (
                  <li key={c.id} className="list-row">
                    <span className="min-w-0 flex-1">
                      <Link
                        to={`/customers/${c.id}`}
                        className="block font-medium text-brand-text underline-offset-4 hover:underline"
                      >
                        {c.name}
                      </Link>
                      <span className="block text-[11.5px] text-ink-3">
                        {c.phone ?? 'No phone'}
                      </span>
                    </span>
                    <Badge
                      tone={
                        c.creditStatus === 'PAUSED'
                          ? 'warn'
                          : c.creditStatus === 'APPROVED'
                            ? 'good'
                            : 'neutral'
                      }
                    >
                      {label(c.creditStatus)}
                    </Badge>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </section>
  );
}

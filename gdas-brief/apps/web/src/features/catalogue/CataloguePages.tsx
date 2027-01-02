import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Plus } from 'lucide-react';
import {
  BATCH_TRACKED_KINDS,
  INGREDIENT_GROUPS,
  PRODUCT_TYPES,
  UOM_VALUES,
  ingredientGroup,
  knownIngredient,
} from '@gdas/shared';
import {
  ConfirmDialog,
  Empty,
  ErrorNote,
  Loading,
  PageHeader,
  Pagination,
} from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge, Field, Select, Table, Td, Textarea, Th } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/lib/auth';
import { date, label, naira } from '@/lib/format';
import { type Page, useAction, useGet } from '@/lib/query';
import { LocationSelect } from '@/features/inventory/shared';
import { useUrlState } from '@/lib/url-state';

interface Pack {
  id: string;
  name: string;
  uom: string;
  unitsPerPack: string;
  barcode: string | null;
  isSellable: boolean;
  isPurchasable: boolean;
  isDefaultSale: boolean;
  isActive: boolean;
  sellingPrice?: string | null;
}
interface Product {
  id: string;
  sku: string;
  name: string;
  barcode: string | null;
  type: string;
  baseUom: string;
  allowDecimalQty: boolean;
  brand: string | null;
  formulation: string | null;
  nafdacNo: string | null;
  description: string | null;
  isRestricted: boolean;
  tracksBatch: boolean;
  tracksExpiry: boolean;
  sellAtStore: boolean;
  useOnFarm: boolean;
  isActive: boolean;
  version: number;
  category: { id: string; name: string; kind: string };
  packs: Pack[];
  sellingPrice?: string | null;
  ingredients: { id: string; name: string; concentration: string | null }[];
}

export function ProductsPage() {
  const { can, me } = useAuth();
  const [q, setQ] = useUrlState('q', '');
  const [categoryId, setCategoryId] = useUrlState('categoryId', '');
  const [active, setActive] = useUrlState('active', 'true');
  const [page, setPage] = useUrlState('page', 1);
  const categories = useGet<{ items: { id: string; name: string }[] }>('/categories');
  const list = useGet<Page<Product>>('/products', { q, categoryId, active, page, pageSize: 25 });
  const showPrice =
    list.data?.items.some(
      (p) => p.packs.some((k) => k.sellingPrice !== undefined) || p.sellingPrice !== undefined,
    ) ?? false;
  return (
    <section>
      <PageHeader
        title="Products"
        description="Everything GDAS sells or uses: packs, selling prices and stock rules."
        actions={
          can('create', 'Product') && (
            <>
              {/* D42: produce prices stay with the Admin and Operations Manager. */}
              {me?.role !== 'SALES_MANAGER' && (
                <Button asChild variant="outline">
                  <Link to="/catalogue/produce-prices">Daily produce prices</Link>
                </Button>
              )}
              <Button asChild>
                <Link to="/catalogue/new">
                  <Plus aria-hidden /> New product
                </Link>
              </Button>
            </>
          )
        }
      />
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <Field label="Search" htmlFor="p-q">
          <Input
            id="p-q"
            value={q}
            onChange={(e) => {
              setPage(1);
              setQ(e.target.value);
            }}
            placeholder="Name, SKU, barcode or brand"
          />
        </Field>
        <Field label="Category" htmlFor="p-cat">
          <Select
            id="p-cat"
            value={categoryId}
            onChange={(e) => {
              setPage(1);
              setCategoryId(e.target.value);
            }}
          >
            <option value="">All categories</option>
            {categories.data?.items.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Show" htmlFor="p-active">
          <Select
            id="p-active"
            value={active}
            onChange={(e) => {
              setPage(1);
              setActive(e.target.value);
            }}
          >
            <option value="true">Active products</option>
            <option value="false">Inactive products</option>
            <option value="all">All</option>
          </Select>
        </Field>
      </div>
      {list.isPending && <Loading />}
      <ErrorNote error={list.error} />
      {list.data && list.data.items.length === 0 && (
        <Empty
          title="No products found"
          hint="Add products one by one, or load them from a spreadsheet under Settings, Imports."
          action={
            can('create', 'Product') ? (
              <Button asChild>
                <Link to="/catalogue/new">New product</Link>
              </Button>
            ) : undefined
          }
        />
      )}
      {list.data && list.data.items.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>Product</Th>
              <Th>Category</Th>
              <Th>Unit</Th>
              <Th>Packs</Th>
              {showPrice && <Th className="text-right">Price</Th>}
              <Th>Status</Th>
            </tr>
          </thead>
          <tbody>
            {list.data.items.map((p) => {
              const def = p.packs.find((k) => k.isDefaultSale);
              return (
                <tr key={p.id}>
                  <Td>
                    <Link
                      className="font-medium text-primary underline-offset-4 hover:underline"
                      to={`/catalogue/${p.id}`}
                    >
                      {p.name}
                    </Link>
                    <div className="text-xs text-muted-foreground">
                      {p.sku}
                      {p.brand ? ` · ${p.brand}` : ''}
                    </div>
                  </Td>
                  <Td>{p.category.name}</Td>
                  <Td>{p.baseUom.toLowerCase()}</Td>
                  <Td>
                    {p.packs
                      .filter((k) => k.isActive)
                      .map((k) => k.name)
                      .join(', ') || '—'}
                  </Td>
                  {showPrice && (
                    <Td className="text-right tabular-nums">
                      {naira(def?.sellingPrice ?? p.sellingPrice)}
                    </Td>
                  )}
                  <Td>
                    <div className="flex flex-wrap gap-1">
                      {!p.isActive && <Badge tone="neutral">Inactive</Badge>}
                      {p.isRestricted && <Badge tone="bad">Restricted</Badge>}
                      {p.tracksBatch && <Badge tone="info">Batches</Badge>}
                    </div>
                  </Td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      )}
      {list.data && (
        <Pagination page={page} pageSize={25} total={list.data.total} onPage={setPage} />
      )}
    </section>
  );
}

interface ProductForm {
  name: string;
  categoryId: string;
  type: string;
  baseUom: string;
  sku: string;
  barcode: string;
  brand: string;
  formulation: string;
  nafdacNo: string;
  description: string;
  allowDecimalQty: boolean;
  isRestricted: boolean;
  tracksBatch: boolean;
  tracksExpiry: boolean;
  sellAtStore: boolean;
  useOnFarm: boolean;
  packName: string;
  packUnits: string;
  sellingPrice: string;
}

const EMPTY: ProductForm = {
  name: '',
  categoryId: '',
  type: 'INPUT',
  baseUom: 'EACH',
  sku: '',
  barcode: '',
  brand: '',
  formulation: '',
  nafdacNo: '',
  description: '',
  allowDecimalQty: false,
  isRestricted: false,
  tracksBatch: false,
  tracksExpiry: false,
  sellAtStore: true,
  useOnFarm: false,
  packName: '',
  packUnits: '',
  sellingPrice: '',
};

const nullIfBlank = (s: string) => (s.trim() === '' ? null : s.trim());

function Details({
  form,
  setForm,
  creating,
  kind,
  frozen,
}: {
  form: ProductForm;
  setForm: (f: ProductForm) => void;
  creating: boolean;
  kind?: string;
  frozen?: boolean;
}) {
  const categories = useGet<{ items: { id: string; name: string; kind: string }[] }>('/categories');
  const set = <K extends keyof ProductForm>(k: K, v: ProductForm[K]) =>
    setForm({ ...form, [k]: v });
  const cat = categories.data?.items.find((c) => c.id === form.categoryId);
  const mustBatch = BATCH_TRACKED_KINDS.includes(cat?.kind ?? kind ?? '');
  // D42: whether a product is restricted stays with the Admin and Operations Manager (the server refuses a change).
  const { me } = useAuth();
  const salesManager = me?.role === 'SALES_MANAGER';
  const check = (k: keyof ProductForm, text: string) => (
    <label className="flex items-center gap-2 text-sm">
      <input
        type="checkbox"
        checked={form[k] as boolean}
        disabled={
          (k === 'tracksBatch' && (mustBatch || frozen)) ||
          (k === 'allowDecimalQty' && form.type === 'PRODUCE') ||
          (k === 'isRestricted' && salesManager)
        }
        onChange={(e) => set(k, e.target.checked as never)}
      />
      {text}
    </label>
  );
  return (
    <div className="grid gap-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name" htmlFor="pf-name">
          <Input id="pf-name" value={form.name} onChange={(e) => set('name', e.target.value)} />
        </Field>
        <Field label="Category" htmlFor="pf-cat">
          <Select
            id="pf-cat"
            value={form.categoryId}
            onChange={(e) => {
              const c = categories.data?.items.find((x) => x.id === e.target.value);
              setForm({
                ...form,
                categoryId: e.target.value,
                tracksBatch: BATCH_TRACKED_KINDS.includes(c?.kind ?? '') ? true : form.tracksBatch,
                tracksExpiry: BATCH_TRACKED_KINDS.includes(c?.kind ?? '')
                  ? true
                  : form.tracksExpiry,
                ...(c?.kind === 'PRODUCE'
                  ? { type: 'PRODUCE', baseUom: 'KG', allowDecimalQty: true }
                  : {}),
              });
            }}
          >
            <option value="">Choose…</option>
            {categories.data?.items.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Type" htmlFor="pf-type">
          <Select
            id="pf-type"
            value={form.type}
            disabled={frozen}
            onChange={(e) => set('type', e.target.value)}
          >
            {PRODUCT_TYPES.map((t) => (
              <option key={t} value={t}>
                {label(t)}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label="Unit stock is counted in"
          htmlFor="pf-uom"
          hint={
            frozen
              ? 'Fixed once stock has moved.'
              : 'Everything is stocked in this unit; packs are bigger bundles of it.'
          }
        >
          <Select
            id="pf-uom"
            value={form.baseUom}
            disabled={frozen}
            onChange={(e) => set('baseUom', e.target.value)}
          >
            {UOM_VALUES.map((u) => (
              <option key={u} value={u}>
                {label(u)}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label="SKU"
          htmlFor="pf-sku"
          hint={
            creating
              ? 'Leave blank to generate one.'
              : frozen
                ? 'Fixed once stock has moved.'
                : undefined
          }
        >
          <Input
            id="pf-sku"
            value={form.sku}
            disabled={!creating && frozen}
            onChange={(e) => set('sku', e.target.value)}
          />
        </Field>
        <Field label="Barcode" htmlFor="pf-barcode">
          <Input
            id="pf-barcode"
            value={form.barcode}
            onChange={(e) => set('barcode', e.target.value)}
          />
        </Field>
        <Field label="Brand" htmlFor="pf-brand">
          <Input id="pf-brand" value={form.brand} onChange={(e) => set('brand', e.target.value)} />
        </Field>
        <Field label="Formulation" htmlFor="pf-form">
          <Input
            id="pf-form"
            value={form.formulation}
            onChange={(e) => set('formulation', e.target.value)}
          />
        </Field>
        <Field label="NAFDAC number" htmlFor="pf-nafdac">
          <Input
            id="pf-nafdac"
            value={form.nafdacNo}
            onChange={(e) => set('nafdacNo', e.target.value)}
          />
        </Field>
      </div>
      <Field label="Description" htmlFor="pf-desc">
        <Textarea
          id="pf-desc"
          value={form.description}
          onChange={(e) => set('description', e.target.value)}
        />
      </Field>
      <fieldset className="grid gap-2 sm:grid-cols-2">
        <legend className="mb-1 text-sm font-medium">Rules</legend>
        {check('allowDecimalQty', 'Quantities can have decimals')}
        {check(
          'tracksBatch',
          mustBatch ? 'Tracks batches (required for this category)' : 'Tracks batches',
        )}
        {check('tracksExpiry', 'Tracks expiry dates')}
        {check('isRestricted', 'Restricted: a farm treatment with it needs the Admin')}
        {check('sellAtStore', 'Sold at the stores')}
        {check('useOnFarm', 'Used on the farms')}
      </fieldset>
    </div>
  );
}

export function NewProductPage() {
  const navigate = useNavigate();
  const [form, setForm] = useState<ProductForm>(EMPTY);
  // Half a pack would be dropped, and its price saved as the price of one millilitre or gram.
  const packNeeds =
    form.packName.trim() && !form.packUnits.trim()
      ? 'Say how many units one pack holds.'
      : !form.packName.trim() && form.packUnits.trim()
        ? 'Give the pack a name.'
        : null;
  const create = useAction<{ id: string }>(
    () => ({
      path: '/products',
      body: {
        name: form.name.trim(),
        categoryId: form.categoryId,
        type: form.type,
        baseUom: form.baseUom,
        sku: form.sku.trim() || undefined,
        barcode: nullIfBlank(form.barcode),
        brand: nullIfBlank(form.brand),
        formulation: nullIfBlank(form.formulation),
        nafdacNo: nullIfBlank(form.nafdacNo),
        description: nullIfBlank(form.description),
        allowDecimalQty: form.allowDecimalQty,
        isRestricted: form.isRestricted,
        tracksBatch: form.tracksBatch,
        tracksExpiry: form.tracksExpiry,
        sellAtStore: form.sellAtStore,
        useOnFarm: form.useOnFarm,
        ...(form.packName.trim() && form.packUnits
          ? {
              defaultPack: {
                name: form.packName.trim(),
                uom: form.baseUom === 'EACH' ? 'PACK' : form.baseUom,
                unitsPerPack: form.packUnits,
              },
            }
          : {}),
        ...(form.sellingPrice ? { sellingPrice: form.sellingPrice } : {}),
      },
    }),
    {
      invalidate: ['/products'],
      onSuccess: (p) => void navigate(`/catalogue/${p.id}`),
      success: {
        title: `${form.name.trim()} is in the catalogue`,
        body: form.sellingPrice
          ? 'Next, bring stock in with a purchase order or a transfer.'
          : 'Next, give it a selling price, then bring stock in with a purchase order or a transfer.',
        next: [
          { label: 'Add another product', to: '/catalogue/new' },
          { label: 'New purchase order', to: '/purchasing/orders/new' },
        ],
      },
    },
  );
  return (
    <section className="mx-auto max-w-3xl">
      <PageHeader title="New product" back={{ to: '/catalogue', label: 'Products' }} />
      <div className="grid gap-6">
        <Details form={form} setForm={setForm} creating />
        <Card>
          <CardHeader>
            <CardTitle className="text-base">First pack and price (optional)</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-3">
            <Field label="Pack name" htmlFor="pf-pack" hint="For example bottle or 25 kg bag.">
              <Input
                id="pf-pack"
                value={form.packName}
                onChange={(e) => setForm({ ...form, packName: e.target.value })}
              />
            </Field>
            <Field label="Units in one pack" htmlFor="pf-units" hint="In the unit above.">
              <Input
                id="pf-units"
                inputMode="decimal"
                value={form.packUnits}
                onChange={(e) => setForm({ ...form, packUnits: e.target.value })}
              />
            </Field>
            <Field
              label="Selling price (₦)"
              htmlFor="pf-price"
              hint={
                form.packName.trim()
                  ? `For one ${form.packName.trim()}.`
                  : `For one ${label(form.baseUom).toLowerCase()}, or name a pack to price that.`
              }
            >
              <Input
                id="pf-price"
                inputMode="decimal"
                value={form.sellingPrice}
                onChange={(e) => setForm({ ...form, sellingPrice: e.target.value })}
              />
            </Field>
            {packNeeds && (
              <p role="alert" className="text-sm text-bad-fg sm:col-span-3">
                {packNeeds}
              </p>
            )}
          </CardContent>
        </Card>
        <ErrorNote error={create.error} />
        <div>
          <Button
            disabled={
              create.isPending || !form.name.trim() || !form.categoryId || packNeeds !== null
            }
            onClick={() => create.mutate()}
          >
            Create product
          </Button>
        </div>
      </div>
    </section>
  );
}

export function ProductPage() {
  const { id = '' } = useParams();
  const { can } = useAuth();
  const q = useGet<Product>(`/products/${id}`);
  const editable = can('update', 'Product');
  const canPrice = can('update', 'Price');
  const [form, setForm] = useState<ProductForm | null>(null);
  const [saved, setSaved] = useState(false);
  const moved = useGet<{ locations: { qtyOnHand: string }[] }>(
    `/stock/${id}/locations`,
    undefined,
    { enabled: !!q.data },
  );
  const hasStock = moved.data?.locations.some((l) => Number(l.qtyOnHand) !== 0) ?? false;
  const [deactivate, setDeactivate] = useState(false);
  const [reason, setReason] = useState('');
  const [force, setForce] = useState(false);

  const current = q.data;
  const f: ProductForm | null =
    form ??
    (current
      ? {
          ...EMPTY,
          name: current.name,
          categoryId: current.category.id,
          type: current.type,
          baseUom: current.baseUom,
          sku: current.sku,
          barcode: current.barcode ?? '',
          brand: current.brand ?? '',
          formulation: current.formulation ?? '',
          nafdacNo: current.nafdacNo ?? '',
          description: current.description ?? '',
          allowDecimalQty: current.allowDecimalQty,
          isRestricted: current.isRestricted,
          tracksBatch: current.tracksBatch,
          tracksExpiry: current.tracksExpiry,
          sellAtStore: current.sellAtStore,
          useOnFarm: current.useOnFarm,
        }
      : null);

  const save = useAction<unknown>(
    () => ({
      path: `/products/${id}`,
      method: 'PATCH',
      body: {
        version: current!.version,
        name: f!.name.trim(),
        categoryId: f!.categoryId,
        sku: f!.sku.trim(),
        barcode: nullIfBlank(f!.barcode),
        brand: nullIfBlank(f!.brand),
        formulation: nullIfBlank(f!.formulation),
        nafdacNo: nullIfBlank(f!.nafdacNo),
        description: nullIfBlank(f!.description),
        allowDecimalQty: f!.allowDecimalQty,
        isRestricted: f!.isRestricted,
        tracksBatch: f!.tracksBatch,
        tracksExpiry: f!.tracksExpiry,
        sellAtStore: f!.sellAtStore,
        useOnFarm: f!.useOnFarm,
      },
    }),
    {
      invalidate: ['/products', `/products/${id}`],
      onSuccess: () => {
        setForm(null);
        setSaved(true);
      },
    },
  );
  const toggle = useAction<unknown, boolean>(
    (on) => ({
      path: `/products/${id}/${on ? 'activate' : 'deactivate'}`,
      body: { reason: reason.trim(), confirmStockWrittenOff: force || undefined },
    }),
    {
      invalidate: ['/products', `/products/${id}`],
      onSuccess: () => {
        setDeactivate(false);
        setReason('');
        setForce(false);
      },
    },
  );

  if (q.isPending) return <Loading />;
  if (q.error || !current || !f) return <ErrorNote error={q.error} />;
  return (
    <section className="mx-auto max-w-4xl">
      <PageHeader
        title={current.name}
        description={`${current.sku} · ${current.category.name}`}
        back={{ to: '/catalogue', label: 'Products' }}
        actions={
          <>
            {!current.isActive && <Badge tone="neutral">Inactive</Badge>}
            <Button asChild variant="outline">
              <Link to={`/inventory/products/${id}`}>Stock card</Link>
            </Button>
          </>
        }
      />
      <div className="grid gap-6">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Details</CardTitle>
          </CardHeader>
          <CardContent>
            <fieldset disabled={!editable} className="grid gap-4">
              <Details
                form={f}
                setForm={setForm}
                creating={false}
                kind={current.category.kind}
                frozen={hasStock || undefined}
              />
              <ErrorNote error={save.error} />
              {editable && (
                <div className="flex flex-wrap items-center gap-3">
                  <Button disabled={save.isPending || !form} onClick={() => save.mutate()}>
                    Save changes
                  </Button>
                  {saved && !form && (
                    <span role="status" className="text-sm text-muted-foreground">
                      Saved.
                    </span>
                  )}
                </div>
              )}
            </fieldset>
          </CardContent>
        </Card>
        <PacksCard product={current} editable={editable} canPrice={canPrice} />
        {canPrice && <PricesCard productId={id} packs={current.packs} />}
        {editable && <ReorderCard productId={id} />}
        <IngredientsCard product={current} editable={editable} />
        {editable && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                {current.isActive ? 'Stop selling this product' : 'Bring this product back'}
              </CardTitle>
            </CardHeader>
            <CardContent className="grid gap-3">
              <p className="text-sm text-muted-foreground">
                {current.isActive
                  ? 'It disappears from sales and advice. History is kept. Stock on hand must be sold, moved or written off first.'
                  : 'It will show again in sales and advice.'}
              </p>
              <div>
                <Button
                  variant={current.isActive ? 'destructive' : 'default'}
                  onClick={() => setDeactivate(true)}
                >
                  {current.isActive ? 'Deactivate' : 'Activate'}
                </Button>
              </div>
            </CardContent>
          </Card>
        )}
      </div>
      <ConfirmDialog
        open={deactivate}
        title={current.isActive ? `Deactivate ${current.name}?` : `Activate ${current.name}?`}
        body={
          current.isActive && hasStock
            ? 'This product still has stock on hand. Only an Admin can deactivate it, after confirming the stock is dealt with.'
            : 'You can reverse this later.'
        }
        confirmLabel={current.isActive ? 'Deactivate' : 'Activate'}
        destructive={current.isActive}
        busy={toggle.isPending}
        onCancel={() => setDeactivate(false)}
        onConfirm={() => toggle.mutate(!current.isActive)}
      >
        <Field label="Reason (required)" htmlFor="pf-reason">
          <Textarea id="pf-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        {current.isActive && hasStock && (
          <label className="flex items-start gap-2 text-sm">
            <input
              className="mt-1"
              type="checkbox"
              checked={force}
              onChange={(e) => setForce(e.target.checked)}
            />
            I confirm the stock has been dealt with outside the system (Admin only).
          </label>
        )}
        <ErrorNote error={toggle.error} />
      </ConfirmDialog>
    </section>
  );
}

function PacksCard({
  product,
  editable,
  canPrice,
}: {
  product: Product;
  editable: boolean;
  canPrice: boolean;
}) {
  const [name, setName] = useState('');
  const [units, setUnits] = useState('');
  const [barcode, setBarcode] = useState('');
  const add = useAction(
    () => ({
      path: `/products/${product.id}/packs`,
      body: {
        name: name.trim(),
        uom: product.baseUom === 'EACH' ? 'PACK' : product.baseUom,
        unitsPerPack: units,
        barcode: barcode.trim() || undefined,
      },
    }),
    {
      invalidate: ['/products'],
      onSuccess: () => {
        setName('');
        setUnits('');
        setBarcode('');
      },
    },
  );
  const makeDefault = useAction<unknown, string>(
    (packId) => ({
      path: `/products/${product.id}/packs/${packId}`,
      method: 'PATCH',
      body: { isDefaultSale: true },
    }),
    { invalidate: ['/products'] },
  );
  const showPrice = product.packs.some((k) => k.sellingPrice !== undefined);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Packs</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4">
        {product.packs.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No packs. Sales use the base unit ({product.baseUom.toLowerCase()}).
          </p>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Pack</Th>
                <Th className="text-right">Holds</Th>
                {showPrice && canPrice && <Th className="text-right">Price</Th>}
                <Th>Used for</Th>
                {editable && <Th />}
              </tr>
            </thead>
            <tbody>
              {product.packs.map((k) => (
                <tr key={k.id}>
                  <Td>
                    {k.name}
                    {k.barcode && <div className="text-xs text-muted-foreground">{k.barcode}</div>}
                  </Td>
                  <Td className="text-right tabular-nums">
                    {k.unitsPerPack} {product.baseUom.toLowerCase()}
                  </Td>
                  {showPrice && canPrice && (
                    <Td className="text-right tabular-nums">{naira(k.sellingPrice)}</Td>
                  )}
                  <Td>
                    <div className="flex flex-wrap gap-1">
                      {k.isDefaultSale && <Badge tone="good">Default sale</Badge>}
                      {k.isPurchasable && <Badge>Purchasing</Badge>}
                      {!k.isActive && <Badge tone="neutral">Inactive</Badge>}
                    </div>
                  </Td>
                  {editable && (
                    <Td>
                      {!k.isDefaultSale && k.isActive && k.isSellable && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={makeDefault.isPending}
                          onClick={() => makeDefault.mutate(k.id)}
                        >
                          Make default
                        </Button>
                      )}
                    </Td>
                  )}
                </tr>
              ))}
            </tbody>
          </Table>
        )}
        {editable && (
          <form
            className="grid gap-3 sm:grid-cols-4"
            onSubmit={(e) => {
              e.preventDefault();
              add.mutate();
            }}
          >
            <Field label="New pack name" htmlFor="pk-name">
              <Input id="pk-name" value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label="Units in the pack" htmlFor="pk-units">
              <Input
                id="pk-units"
                inputMode="decimal"
                value={units}
                onChange={(e) => setUnits(e.target.value)}
              />
            </Field>
            <Field label="Barcode" htmlFor="pk-bar">
              <Input id="pk-bar" value={barcode} onChange={(e) => setBarcode(e.target.value)} />
            </Field>
            <div className="flex items-end">
              <Button type="submit" disabled={add.isPending || !name.trim() || !units}>
                Add pack
              </Button>
            </div>
          </form>
        )}
        <ErrorNote error={add.error ?? makeDefault.error} />
      </CardContent>
    </Card>
  );
}

interface PriceRow {
  id: string;
  packId: string | null;
  sellingPrice: string;
  effectiveFrom: string;
  setByName: string | null;
  isFuture: boolean;
}

function PricesCard({ productId, packs }: { productId: string; packs: Pack[] }) {
  const history = useGet<{ items: PriceRow[] }>(`/products/${productId}/prices`);
  const [packId, setPackId] = useState('');
  const [price, setPrice] = useState('');
  const [from, setFrom] = useState('');
  const set = useAction(
    () => ({
      path: `/products/${productId}/prices`,
      body: {
        packId: packId || (packs.find((k) => k.isDefaultSale)?.id ?? null),
        sellingPrice: price,
        effectiveFrom: from ? new Date(`${from}T00:00:00+01:00`).toISOString() : undefined,
      },
    }),
    {
      invalidate: ['/products'],
      onSuccess: () => {
        setPrice('');
        setFrom('');
      },
    },
  );
  const packName = (id: string | null) =>
    id ? (packs.find((k) => k.id === id)?.name ?? 'Pack') : 'Base unit';
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Selling price</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4">
        <form
          className="grid gap-3 sm:grid-cols-4"
          onSubmit={(e) => {
            e.preventDefault();
            set.mutate();
          }}
        >
          <Field label="Price for" htmlFor="pr-pack">
            <Select id="pr-pack" value={packId} onChange={(e) => setPackId(e.target.value)}>
              <option value="">
                {packs.find((k) => k.isDefaultSale)?.name ?? 'Base unit'} (default)
              </option>
              {packs
                .filter((k) => !k.isDefaultSale)
                .map((k) => (
                  <option key={k.id} value={k.id}>
                    {k.name}
                  </option>
                ))}
            </Select>
          </Field>
          <Field label="New price (₦)" htmlFor="pr-price">
            <Input
              id="pr-price"
              inputMode="decimal"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
            />
          </Field>
          <Field label="Starts on" htmlFor="pr-from" hint="Blank means now.">
            <Input
              id="pr-from"
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            />
          </Field>
          <div className="flex items-end">
            <Button type="submit" disabled={set.isPending || !price}>
              Set price
            </Button>
          </div>
        </form>
        <ErrorNote error={set.error} />
        {history.data && history.data.items.length > 0 && (
          <Table>
            <thead>
              <tr>
                <Th>For</Th>
                <Th className="text-right">Price</Th>
                <Th>From</Th>
                <Th>Set by</Th>
              </tr>
            </thead>
            <tbody>
              {history.data.items.map((r) => (
                <tr key={r.id}>
                  <Td>{packName(r.packId)}</Td>
                  <Td className="text-right tabular-nums">{naira(r.sellingPrice)}</Td>
                  <Td>
                    {date(r.effectiveFrom)} {r.isFuture && <Badge tone="info">Upcoming</Badge>}
                  </Td>
                  <Td>{r.setByName ?? '—'}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

interface ReorderRow {
  locationId: string;
  minLevel: string;
  reorderQty: string | null;
  coverDays: number | null;
  location: { name: string };
}

function ReorderCard({ productId }: { productId: string }) {
  const q = useGet<{ items: ReorderRow[] }>(`/products/${productId}/reorder-settings`);
  const [locationId, setLocationId] = useState('');
  const [min, setMin] = useState('');
  const [reorderQty, setReorderQty] = useState('');
  const save = useAction<unknown, ReorderRow[]>(
    (rows) => ({
      path: `/products/${productId}/reorder-settings`,
      method: 'PUT',
      body: {
        settings: rows.map((r) => ({
          locationId: r.locationId,
          minLevel: r.minLevel,
          reorderQty: r.reorderQty,
          coverDays: r.coverDays,
        })),
      },
    }),
    {
      invalidate: [`/products/${productId}/reorder-settings`, '/stock'],
      onSuccess: () => {
        setMin('');
        setReorderQty('');
        setLocationId('');
      },
    },
  );
  const rows = q.data?.items ?? [];
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Reorder levels</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4">
        <p className="text-sm text-muted-foreground">
          When stock at a location falls to the minimum, the item shows as low stock.
        </p>
        {rows.length > 0 && (
          <Table>
            <thead>
              <tr>
                <Th>Location</Th>
                <Th className="text-right">Minimum</Th>
                <Th className="text-right">Reorder quantity</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.locationId}>
                  <Td>{r.location.name}</Td>
                  <Td className="text-right tabular-nums">{r.minLevel}</Td>
                  <Td className="text-right tabular-nums">{r.reorderQty ?? '—'}</Td>
                  <Td>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={save.isPending}
                      onClick={() => save.mutate(rows.filter((x) => x.locationId !== r.locationId))}
                    >
                      Remove
                    </Button>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
        <form
          className="grid gap-3 sm:grid-cols-4"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate([
              ...rows.filter((r) => r.locationId !== locationId),
              {
                locationId,
                minLevel: min,
                reorderQty: reorderQty || null,
                coverDays: null,
                location: { name: '' },
              },
            ]);
          }}
        >
          <Field label="Location" htmlFor="ro-loc">
            <LocationSelect
              id="ro-loc"
              label="Location"
              value={locationId}
              onChange={setLocationId}
            />
          </Field>
          <Field label="Minimum level" htmlFor="ro-min">
            <Input
              id="ro-min"
              inputMode="decimal"
              value={min}
              onChange={(e) => setMin(e.target.value)}
            />
          </Field>
          <Field label="Reorder quantity" htmlFor="ro-qty">
            <Input
              id="ro-qty"
              inputMode="decimal"
              value={reorderQty}
              onChange={(e) => setReorderQty(e.target.value)}
            />
          </Field>
          <div className="flex items-end">
            <Button type="submit" disabled={save.isPending || !locationId || min === ''}>
              Save level
            </Button>
          </div>
        </form>
        <ErrorNote error={save.error} />
      </CardContent>
    </Card>
  );
}

const OTHER = '__other__';

/**
 * A product's active ingredients, chosen from the list of ingredients GDAS stocks (grouped by kind), so the advisory
 * knowledge base can link problems to what is on the shelves. Something new can still be typed under "Other"; a known
 * spelling of a listed ingredient is saved under its main name.
 */
function IngredientsCard({ product, editable }: { product: Product; editable: boolean }) {
  const [pick, setPick] = useState('');
  const [typed, setTyped] = useState('');
  const [conc, setConc] = useState('');
  const list = useGet<{ items: { id: string; name: string; isDemo?: boolean }[] }>(
    '/advisory/ingredients',
    { pageSize: 200 },
    { enabled: editable },
  );
  const have = new Set(product.ingredients.map((i) => i.name.toLowerCase()));
  const groups = new Map<string, string[]>();
  for (const i of list.data?.items ?? []) {
    if (i.isDemo || have.has(i.name.toLowerCase())) continue;
    const g = ingredientGroup(i.name);
    groups.set(g, [...(groups.get(g) ?? []), i.name]);
  }
  const order = [...INGREDIENT_GROUPS, 'Other'] as string[];
  const name = pick === OTHER ? (knownIngredient(typed)?.name ?? typed.trim()) : pick;
  const add = useAction(
    () => ({
      path: `/products/${product.id}/ingredients`,
      body: { name, concentration: conc.trim() || undefined },
    }),
    {
      invalidate: ['/products', '/advisory/ingredients'],
      onSuccess: () => {
        setPick('');
        setTyped('');
        setConc('');
      },
    },
  );
  const remove = useAction<unknown, string>(
    (rowId) => ({ path: `/products/${product.id}/ingredients/${rowId}`, method: 'DELETE' }),
    { invalidate: ['/products'] },
  );
  if (
    !['AGROCHEMICAL', 'VET_DRUG', 'VACCINE', 'GROWTH_BOOSTER', 'FERTILIZER'].includes(
      product.category.kind,
    ) &&
    product.ingredients.length === 0
  )
    return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Active ingredients</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-3">
        {product.ingredients.length === 0 ? (
          <p className="text-[13px] text-ink-3">
            None listed. Advice and substitutes rely on these for chemicals and vet drugs.
          </p>
        ) : (
          <ul className="grid text-[13px]" aria-label="Active ingredients of this product">
            {product.ingredients.map((i) => (
              <li key={i.id} className="list-row py-2">
                <span className="min-w-0 flex-1">
                  <span className="font-medium">{i.name}</span>
                  {i.concentration ? <span className="text-ink-3"> · {i.concentration}</span> : ''}
                  <span className="chip ml-2">{ingredientGroup(i.name)}</span>
                </span>
                {editable && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={remove.isPending}
                    onClick={() => remove.mutate(i.id)}
                  >
                    Remove
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        {editable && (
          <form
            className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto]"
            onSubmit={(e) => {
              e.preventDefault();
              add.mutate();
            }}
          >
            <Field label="Ingredient" htmlFor="ing-pick">
              <Select id="ing-pick" value={pick} onChange={(e) => setPick(e.target.value)}>
                <option value="">
                  {list.isPending ? 'Loading the list…' : 'Choose an ingredient'}
                </option>
                {order
                  .filter((g) => groups.has(g))
                  .map((g) => (
                    <optgroup key={g} label={g}>
                      {groups
                        .get(g)!
                        .sort((a, b) => a.localeCompare(b))
                        .map((n) => (
                          <option key={n} value={n}>
                            {n}
                          </option>
                        ))}
                    </optgroup>
                  ))}
                <option value={OTHER}>Other, not on the list…</option>
              </Select>
            </Field>
            {pick === OTHER && (
              <Field
                label="New ingredient"
                htmlFor="ing-name"
                className="sm:col-span-3 sm:row-start-2"
                hint={
                  knownIngredient(typed)
                    ? `On the list as ${knownIngredient(typed)!.name}; it will be saved under that name.`
                    : 'As printed on the label, without the strength.'
                }
              >
                <Input id="ing-name" value={typed} onChange={(e) => setTyped(e.target.value)} />
              </Field>
            )}
            <Field label="Concentration" htmlFor="ing-conc">
              <Input
                id="ing-conc"
                value={conc}
                onChange={(e) => setConc(e.target.value)}
                placeholder="10% EC"
              />
            </Field>
            <div className="flex items-end">
              <Button type="submit" disabled={add.isPending || name.trim().length < 2}>
                <Plus aria-hidden />
                Add
              </Button>
            </div>
          </form>
        )}
        <ErrorNote error={add.error ?? remove.error} />
      </CardContent>
    </Card>
  );
}

interface ProduceRow {
  id: string;
  sku: string;
  name: string;
  pricePerKg: string | null;
  since: string | null;
}

/** One screen to set today's price per kg for every produce item (docs/modules/inventory section 1). */
export function ProducePricesPage() {
  const q = useGet<{ items: ProduceRow[] }>('/prices/produce-daily');
  const [edits, setEdits] = useState<Record<string, string>>({});
  const save = useAction<{ saved: number; changed: number }>(
    () => ({
      path: '/prices/produce-daily',
      body: {
        items: Object.entries(edits)
          .filter(([, v]) => v.trim() !== '')
          .map(([productId, pricePerKg]) => ({ productId, pricePerKg: pricePerKg.trim() })),
      },
    }),
    { invalidate: ['/prices', '/products'], onSuccess: () => setEdits({}) },
  );
  return (
    <section className="mx-auto max-w-3xl">
      <PageHeader
        title="Daily produce prices"
        description="Type today's price per kg. Only the rows you change are saved."
        back={{ to: '/catalogue', label: 'Products' }}
      />
      {q.isPending && <Loading />}
      <ErrorNote error={q.error} />
      {q.data && q.data.items.length === 0 && (
        <Empty title="No produce items" hint="Add a product of type Produce first." />
      )}
      {q.data && q.data.items.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>Item</Th>
              <Th className="text-right">Current price per kg</Th>
              <Th className="w-44">New price per kg</Th>
            </tr>
          </thead>
          <tbody>
            {q.data.items.map((p) => (
              <tr key={p.id}>
                <Td>
                  {p.name}
                  <div className="text-xs text-muted-foreground">
                    {p.since ? `Since ${date(p.since)}` : 'No price yet'}
                  </div>
                </Td>
                <Td className="text-right tabular-nums">{naira(p.pricePerKg)}</Td>
                <Td>
                  <Input
                    aria-label={`New price per kg for ${p.name}`}
                    inputMode="decimal"
                    value={edits[p.id] ?? ''}
                    onChange={(e) => setEdits((s) => ({ ...s, [p.id]: e.target.value }))}
                  />
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      <ErrorNote error={save.error} />
      {save.data && (
        <p role="status" className="mt-3 text-sm">
          {save.data.changed} {save.data.changed === 1 ? 'price' : 'prices'} updated.
        </p>
      )}
      <div className="mt-4">
        <Button
          disabled={save.isPending || Object.values(edits).every((v) => v.trim() === '')}
          onClick={() => save.mutate()}
        >
          Save prices
        </Button>
      </div>
    </section>
  );
}

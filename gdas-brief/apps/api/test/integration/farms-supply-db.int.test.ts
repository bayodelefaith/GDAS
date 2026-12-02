import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp, type TestApp } from '../helpers/harness';
import { mkProduct } from '../helpers/fixtures';

/**
 * Phase 5, slice 1: the farm, expense and supply tables and the rules the database holds by itself. These tests write straight to
 * the tables, so they prove each guarantee does not depend on the application code.
 */
describe('farms, expenses and supply: tables and database rules', () => {
  let t: TestApp;
  const tag = randomBytes(3).toString('hex');
  const userId = 'user-for-tests';
  let farmId: string;
  let plotId: string;
  let cropId: string;
  let cycleId: string;
  let productId: string;
  let customerId: string;
  let storeId: string;
  let seq = 0;
  const n = (p: string) => `${p}-${tag}-${(seq += 1)}`;
  const day = (d: string) => new Date(`${d}T00:00:00Z`);

  beforeAll(async () => {
    t = await startTestApp();
    farmId = (await t.prisma.farm.findFirstOrThrow({ where: { name: 'Akure farm' } })).id;
    plotId = (await t.prisma.plot.create({ data: { farmId, code: n('P'), areaM2: '5000' } })).id;
    cropId = (await t.prisma.crop.create({ data: { name: `Tomato ${tag}`, isDemo: true } })).id;
    cycleId = (
      await t.prisma.cropCycle.create({
        data: {
          number: n('CC'),
          farmId,
          plotId,
          cropId,
          startDate: day('2026-11-01'),
          createdById: userId,
        },
      })
    ).id;
    productId = (await mkProduct(t, { name: `Produce ${tag}`, type: 'PRODUCE', baseUom: 'KG' })).id;
    customerId = (
      await t.prisma.customer.create({
        data: {
          name: 'Buyer',
          phone: `+2348055${tag.replace(/\D/g, '1').padEnd(6, '1').slice(0, 6)}1`,
        },
      })
    ).id;
    storeId = (await t.prisma.location.findFirstOrThrow({ where: { code: 'LOC-CAT' } })).id;
  });
  afterAll(async () => {
    await t?.close();
  });

  describe('the base seed', () => {
    it('has the two farms with their stores, each also a supply source, and the expense categories', async () => {
      const farms = await t.prisma.farm.findMany({
        include: { location: true, unit: true },
        orderBy: { name: 'asc' },
      });
      expect(farms.map((f) => [f.name, f.location.code, f.unit.code])).toEqual([
        ['Akure farm', 'LOC-AKR', 'AKURE_FARM'],
        ['Ibadan farm', 'LOC-IBD', 'IBADAN_FARM'],
      ]);
      const sources = await t.prisma.supplySource.findMany({ where: { type: 'OWN_FARM' } });
      expect(sources.map((s) => s.name).sort()).toEqual(['Akure farm', 'Ibadan farm']);
      const cats = await t.prisma.expenseCategory.findMany();
      expect(cats.length).toBe(21);
      expect(cats.find((c) => c.name === 'Chemicals')?.unitTypes).toEqual(['FARM']);
    });
    it('a unit has one farm, and a farm has its own store', async () => {
      const akure = await t.prisma.farm.findFirstOrThrow({ where: { name: 'Akure farm' } });
      await expect(
        t.prisma.farm.create({
          data: { unitId: akure.unitId, locationId: storeId, name: 'Another' },
        }),
      ).rejects.toThrow();
      await expect(
        t.prisma.farm.update({ where: { id: akure.id }, data: { sizeHa: '0' } }),
      ).rejects.toThrow(/farms_size/);
    });
  });

  describe('plots and cycles', () => {
    it('a plot has an area and a code that is unique within its farm', async () => {
      await expect(
        t.prisma.plot.create({ data: { farmId, code: n('P'), areaM2: '0' } }),
      ).rejects.toThrow(/plots_size/);
      await expect(
        t.prisma.plot.create({ data: { farmId, code: n('P'), areaM2: '100', beds: 0 } }),
      ).rejects.toThrow(/plots_size/);
      const code = n('P');
      await t.prisma.plot.create({ data: { farmId, code, areaM2: '100' } });
      await expect(
        t.prisma.plot.create({ data: { farmId, code, areaM2: '100' } }),
      ).rejects.toThrow();
    });
    it('a cycle cannot end before it starts, and a finished one says when it closed', async () => {
      const mk = (over: Record<string, unknown>) =>
        t.prisma.cropCycle.create({
          data: {
            number: n('CC'),
            farmId,
            plotId,
            cropId,
            startDate: day('2026-11-01'),
            createdById: userId,
            ...over,
          },
        });
      await expect(mk({ expectedHarvestDate: day('2026-10-01') })).rejects.toThrow(
        /crop_cycles_dates/,
      );
      await expect(mk({ status: 'CLOSED' })).rejects.toThrow(/crop_cycles_closed/);
      await expect(mk({ status: 'GROWING', closedAt: new Date() })).rejects.toThrow(
        /crop_cycles_closed/,
      );
      expect((await mk({ status: 'CLOSED', closedAt: new Date() })).status).toBe('CLOSED');
      expect((await mk({ status: 'GROWING', expectedHarvestDate: day('2027-02-01') })).status).toBe(
        'GROWING',
      );
    });
  });

  describe('nursery, transplanting and treatments', () => {
    it('germination cannot exceed what was sown, and is stored with the count', async () => {
      const mk = (over: Record<string, unknown>) =>
        t.prisma.nurseryBatch.create({
          data: {
            number: n('NUR'),
            farmId,
            cropId,
            sowDate: day('2026-11-02'),
            qtySown: 100,
            createdById: userId,
            ...over,
          },
        });
      expect(
        (await mk({ numberGerminated: 90, germinationPct: '90.0000' })).germinationPct?.toString(),
      ).toBe('90');
      await expect(mk({ qtySown: 0 })).rejects.toThrow(/nursery_batches_counts/);
      await expect(mk({ numberGerminated: 101, germinationPct: '101' })).rejects.toThrow(
        /nursery_batches_counts/,
      );
      await expect(mk({ numberGerminated: 50 })).rejects.toThrow(/nursery_batches_counts/); // the percentage is stored with the count
      await expect(mk({ seedQtyBase: '5' })).rejects.toThrow(/nursery_batches_seed/); // a quantity of seed names the product
      await expect(mk({ seedProductId: productId })).rejects.toThrow(/nursery_batches_seed/);
    });
    it('the total planted is beds times plants per bed', async () => {
      const mk = (over: Record<string, unknown>) =>
        t.prisma.transplanting.create({
          data: { cropCycleId: cycleId, date: day('2026-11-10'), createdById: userId, ...over },
        });
      expect(
        (await mk({ noOfBeds: 12, populationPerBed: 250, totalPopulation: 3000 })).totalPopulation,
      ).toBe(3000);
      await expect(
        mk({ noOfBeds: 12, populationPerBed: 250, totalPopulation: 2999 }),
      ).rejects.toThrow(/transplanting_counts/);
      await expect(mk({ noOfBeds: 0 })).rejects.toThrow(/transplanting_counts/);
    });
    it('a planned treatment has a date; a done one used something; a dose has its unit; it covers at least one plot', async () => {
      const mk = (over: Record<string, unknown>) =>
        t.prisma.treatment.create({
          data: {
            number: n('TRT'),
            cropCycleId: cycleId,
            plotIds: [plotId],
            appliedAt: new Date(),
            kind: 'INSECTICIDE',
            productId,
            qtyUsedBase: '300',
            createdById: userId,
            ...over,
          },
        });
      expect((await mk({})).status).toBe('DONE');
      expect(
        (await mk({ isPlanned: true, status: 'PLANNED', plannedFor: new Date() })).status,
      ).toBe('PLANNED');
      await expect(mk({ isPlanned: true, status: 'PLANNED' })).rejects.toThrow(/treatments_state/);
      await expect(mk({ status: 'PLANNED', plannedFor: new Date() })).rejects.toThrow(
        /treatments_state/,
      );
      await expect(mk({ qtyUsedBase: '0' })).rejects.toThrow(/treatments_state/);
      await expect(mk({ dosePerKnapsack: '30' })).rejects.toThrow(/treatments_amounts/);
      await expect(mk({ plotIds: [] })).rejects.toThrow(/treatments_amounts/);
      await expect(
        mk({ knapsacks: '0', dosePerKnapsack: '30', dosePerKnapsackUom: 'ML' }),
      ).rejects.toThrow(/treatments_amounts/);
    });
  });

  describe('harvest and farm sales', () => {
    it('a harvest has something in it; an allocation has a quantity, and a store allocation names the store', async () => {
      const h = await t.prisma.harvest.create({
        data: {
          number: n('HRV'),
          cropCycleId: cycleId,
          date: day('2026-12-01'),
          marketableQty: '200',
          wasteQty: '10',
          recordedById: userId,
        },
      });
      await expect(
        t.prisma.harvest.create({
          data: {
            number: n('HRV'),
            cropCycleId: cycleId,
            date: day('2026-12-01'),
            marketableQty: '0',
            wasteQty: '0',
            recordedById: userId,
          },
        }),
      ).rejects.toThrow(/harvests_qty/);
      await expect(
        t.prisma.harvest.create({
          data: {
            number: n('HRV'),
            cropCycleId: cycleId,
            date: day('2026-12-01'),
            marketableQty: '-1',
            wasteQty: '5',
            recordedById: userId,
          },
        }),
      ).rejects.toThrow(/harvests_qty/);
      const alloc = (over: Record<string, unknown>) =>
        t.prisma.harvestAllocation.create({
          data: {
            harvestId: h.id,
            destination: 'SUPPLY',
            qty: '50',
            date: new Date('2026-11-20T00:00:00Z'),
            createdById: userId,
            ...over,
          },
        });
      expect((await alloc({})).destination).toBe('SUPPLY');
      expect(
        (
          await alloc({ destination: 'STORE', locationId: storeId, unitCost: '250.0000' })
        ).unitCost?.toString(),
      ).toBe('250');
      await expect(alloc({ destination: 'STORE' })).rejects.toThrow(/harvest_allocations_rules/);
      await expect(alloc({ qty: '0' })).rejects.toThrow(/harvest_allocations_rules/);
      await expect(alloc({ unitCost: '-1' })).rejects.toThrow(/harvest_allocations_rules/);
    });
    it('a farm sale has a buyer; the manager’s record carries no price; a priced one carries the price and who set it', async () => {
      const mk = (over: Record<string, unknown>) =>
        t.prisma.farmSale.create({
          data: {
            number: n('FS'),
            farmId,
            date: day('2026-12-02'),
            qtySold: '40',
            buyerName: 'Market woman',
            recordedById: userId,
            ...over,
          },
        });
      expect((await mk({})).status).toBe('RECORDED');
      await expect(mk({ buyerName: null })).rejects.toThrow(/farm_sales_rules/);
      await expect(mk({ qtySold: '0' })).rejects.toThrow(/farm_sales_rules/);
      await expect(mk({ unitPrice: '700' })).rejects.toThrow(/farm_sales_rules/); // a recorded sale has no price yet
      await expect(mk({ status: 'PRICED' })).rejects.toThrow(/farm_sales_rules/);
      expect(
        (
          await mk({
            customerId,
            buyerName: null,
            status: 'PRICED',
            unitPrice: '700',
            total: '28000',
            pricedById: userId,
            pricedAt: new Date(),
          })
        ).total?.toString(),
      ).toBe('28000');
    });
    it('a task is done exactly when it has a completion time', async () => {
      const mk = (over: Record<string, unknown>) =>
        t.prisma.farmTask.create({
          data: {
            farmId,
            title: 'Spray',
            dueDate: day('2026-12-05'),
            createdById: userId,
            ...over,
          },
        });
      expect((await mk({})).status).toBe('OPEN');
      await expect(mk({ status: 'DONE' })).rejects.toThrow(/farm_tasks_done/);
      await expect(mk({ completedAt: new Date() })).rejects.toThrow(/farm_tasks_done/);
    });
  });

  describe('expenses', () => {
    const cat = () => t.prisma.expenseCategory.findFirstOrThrow({ where: { name: 'Chemicals' } });
    const unit = () => t.prisma.unit.findFirstOrThrow({ where: { code: 'AKURE_FARM' } });
    const mk = async (over: Record<string, unknown>) =>
      t.prisma.expense.create({
        data: {
          number: n('EXP'),
          unitId: (await unit()).id,
          date: day('2026-12-01'),
          categoryId: (await cat()).id,
          description: 'Sprayer repair',
          submittedById: userId,
          ...over,
        },
      });
    it('a manager’s report has no amount; a confirmed or approved one has an amount and says who', async () => {
      expect((await mk({})).status).toBe('SUBMITTED');
      await expect(mk({ amount: '5000' })).rejects.toThrow(/expenses_amount/); // submitted: the manager gives no amount
      await expect(
        mk({ status: 'CONFIRMED', confirmedById: userId, confirmedAt: new Date() }),
      ).rejects.toThrow(/expenses_amount/);
      await expect(mk({ status: 'CONFIRMED', amount: '5000' })).rejects.toThrow(/expenses_people/);
      expect(
        (
          await mk({
            status: 'CONFIRMED',
            amount: '5000',
            confirmedById: userId,
            confirmedAt: new Date(),
          })
        ).status,
      ).toBe('CONFIRMED');
      await expect(
        mk({ status: 'APPROVED', amount: '5000', confirmedById: userId, confirmedAt: new Date() }),
      ).rejects.toThrow(/expenses_people/);
      expect(
        (
          await mk({
            status: 'APPROVED',
            amount: '5000',
            confirmedById: userId,
            confirmedAt: new Date(),
            approvedById: userId,
            approvedAt: new Date(),
          })
        ).status,
      ).toBe('APPROVED');
      await expect(
        mk({ status: 'CONFIRMED', amount: '0', confirmedById: userId, confirmedAt: new Date() }),
      ).rejects.toThrow(/expenses_amount/);
    });
    it('a queried one says what the question is; an automatic one is born approved', async () => {
      await expect(mk({ status: 'QUERIED' })).rejects.toThrow(/expenses_people/);
      expect((await mk({ status: 'QUERIED', queryNote: 'Which sprayer?' })).queryNote).toBe(
        'Which sprayer?',
      );
      await expect(mk({ source: 'AUTO_STOCK', amount: '100' })).rejects.toThrow(
        /expenses_(amount|people)/,
      );
      expect(
        (
          await mk({
            source: 'AUTO_STOCK',
            status: 'APPROVED',
            amount: '100',
            approvedById: userId,
            approvedAt: new Date(),
          })
        ).source,
      ).toBe('AUTO_STOCK');
    });
    it('a document number is never used twice', async () => {
      const a = await mk({});
      await expect(mk({ number: a.number })).rejects.toThrow();
    });
  });

  describe('supply', () => {
    const order = (over: Record<string, unknown>) =>
      t.prisma.supplyOrder.create({
        data: {
          number: n('SUP'),
          destinationType: 'EXTERNAL_BUYER',
          customerId,
          orderDate: day('2026-12-01'),
          createdById: userId,
          ...over,
        },
      });
    it('an order to an outside buyer names the buyer and no store; one to our own store the reverse; a cancelled one says why', async () => {
      expect((await order({})).status).toBe('ORDERED');
      expect(
        (
          await order({
            destinationType: 'OWN_STORE',
            customerId: null,
            destinationLocationId: storeId,
          })
        ).destinationType,
      ).toBe('OWN_STORE');
      await expect(order({ customerId: null })).rejects.toThrow(/supply_orders_destination/);
      await expect(order({ destinationLocationId: storeId })).rejects.toThrow(
        /supply_orders_destination/,
      );
      await expect(order({ destinationType: 'OWN_STORE', customerId: null })).rejects.toThrow(
        /supply_orders_destination/,
      );
      await expect(
        order({ destinationType: 'OWN_STORE', destinationLocationId: storeId }),
      ).rejects.toThrow(/supply_orders_destination/);
      await expect(order({ status: 'CANCELLED' })).rejects.toThrow(/supply_orders_cancelled/);
      expect((await order({ status: 'CANCELLED', cancelledReason: 'Buyer withdrew' })).status).toBe(
        'CANCELLED',
      );
    });
    it('an order to our own store can have no invoice, and one to an outside buyer no transfer', async () => {
      await expect(
        order({
          destinationType: 'OWN_STORE',
          customerId: null,
          destinationLocationId: storeId,
          invoiceId: 'inv-x',
        }),
      ).rejects.toThrow(/supply_orders_destination/);
      await expect(order({ transferId: 'trf-x' })).rejects.toThrow(/supply_orders_destination/);
    });
    it('kilograms: accepted is delivered less rejected, nothing is negative; pickup waste is part of what was collected', async () => {
      const o = await order({});
      const line = (over: Record<string, unknown>) =>
        t.prisma.supplyOrderLine.create({
          data: { supplyOrderId: o.id, productId, qtyRequestedKg: '100', ...over },
        });
      expect(
        (
          await line({ qtyDeliveredKg: '98', qtyRejectedKg: '3', qtyAcceptedKg: '95' })
        ).qtyAcceptedKg?.toString(),
      ).toBe('95');
      await expect(
        line({ qtyDeliveredKg: '98', qtyRejectedKg: '3', qtyAcceptedKg: '96' }),
      ).rejects.toThrow(/supply_order_lines_qty/);
      await expect(line({ qtyRequestedKg: '0' })).rejects.toThrow(/supply_order_lines_qty/);
      await expect(line({ qtySourcedKg: '-1' })).rejects.toThrow(/supply_order_lines_qty/);

      const l = await line({});
      const source = await t.prisma.supplySource.findFirstOrThrow({
        where: { name: 'Akure farm' },
      });
      const sourcing = (over: Record<string, unknown>) =>
        t.prisma.supplySourcing.create({
          data: {
            supplyOrderLineId: l.id,
            sourceId: source.id,
            collectedAt: new Date(),
            qtyCollectedKg: '60',
            qtyWeighedKg: '60',
            recordedById: userId,
            ...over,
          },
        });
      expect((await sourcing({ wasteAtPickupKg: '5' })).wasteAtPickupKg.toString()).toBe('5');
      await expect(sourcing({ wasteAtPickupKg: '61' })).rejects.toThrow(/supply_sourcings_qty/);
      await expect(sourcing({ qtyCollectedKg: '0' })).rejects.toThrow(/supply_sourcings_qty/);
      await expect(sourcing({ purchasePricePerKg: '-1' })).rejects.toThrow(/supply_sourcings_qty/);
    });
    it('trips, waste and payments have amounts above zero (a trip cost may be zero); a trip is shared once per order', async () => {
      const o = await order({});
      const trip = await t.prisma.deliveryTrip.create({
        data: { number: n('TRP'), tripDate: day('2026-12-03'), recordedById: userId, cost: '6000' },
      });
      await expect(
        t.prisma.deliveryTrip.create({
          data: { number: n('TRP'), tripDate: day('2026-12-03'), recordedById: userId, cost: '-1' },
        }),
      ).rejects.toThrow(/delivery_trips_amounts/);
      await t.prisma.tripOrder.create({
        data: { tripId: trip.id, supplyOrderId: o.id, dispatchedKg: '100', allocatedCost: '4000' },
      });
      await expect(
        t.prisma.tripOrder.create({
          data: { tripId: trip.id, supplyOrderId: o.id, dispatchedKg: '1' },
        }),
      ).rejects.toThrow();
      await expect(
        t.prisma.tripOrder.update({
          where: { tripId_supplyOrderId: { tripId: trip.id, supplyOrderId: o.id } },
          data: { dispatchedKg: '-1' },
        }),
      ).rejects.toThrow(/trip_orders_amounts/);
      await expect(
        t.prisma.supplyWaste.create({
          data: {
            supplyOrderId: o.id,
            stage: 'TRANSIT',
            qtyKg: '0',
            reason: 'Spoiled',
            recordedById: userId,
          },
        }),
      ).rejects.toThrow(/supply_waste_qty/);
      const source = await t.prisma.supplySource.create({
        data: { name: n('Farmer'), type: 'EXTERNAL' },
      });
      await expect(
        t.prisma.sourcePayment.create({
          data: {
            number: n('SPY'),
            sourceId: source.id,
            paidAt: day('2026-12-04'),
            amount: '0',
            method: 'CASH',
            recordedById: userId,
          },
        }),
      ).rejects.toThrow(/source_payments_amount/);
      expect(
        (
          await t.prisma.sourcePayment.create({
            data: {
              number: n('SPY'),
              sourceId: source.id,
              paidAt: day('2026-12-04'),
              amount: '24000',
              method: 'TRANSFER',
              recordedById: userId,
            },
          })
        ).amount.toString(),
      ).toBe('24000');
    });
    it('a source name is unique', async () => {
      const name = n('Source');
      await t.prisma.supplySource.create({ data: { name, type: 'EXTERNAL' } });
      await expect(
        t.prisma.supplySource.create({ data: { name, type: 'EXTERNAL' } }),
      ).rejects.toThrow();
    });
  });
});

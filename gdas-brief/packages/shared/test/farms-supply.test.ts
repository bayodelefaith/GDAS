import { describe, expect, it } from 'vitest';
import {
  allocateTripCost,
  allocationCheck,
  allocationValue,
  canMoveCycle,
  createCycleSchema,
  createNurseryBatchSchema,
  createPlotSchema,
  createTransplantingSchema,
  cycleStatusSchema,
  isCycleActive,
  seedAttributesSchema,
  cycleResult,
  cycleYield,
  germinationPct,
  goodKg,
  isFullySourced,
  nextOccurrence,
  nextServiceDue,
  plotHectares,
  productionCostPerKg,
  supplyLineTotal,
  supplyOrderResult,
  totalPopulation,
  treatmentQtyBase,
  wasteAboveAlert,
} from '../src';

describe('supply costing (docs/05 §14)', () => {
  /**
   * S1: 100 kg of tomatoes for an external buyer at ₦600. Source A collected 60 kg at ₦400, 5 kg sorted out at pickup. Own farm
   * collected 45 kg at ₦250. 100 kg dispatched, 2 kg lost in transit, 98 delivered, 3 rejected, 95 accepted. The trip cost ₦6,000,
   * shared with another order carrying 50 kg.
   */
  it('S1: total cost 39,250; revenue 57,000; profit 17,750; cost per kg accepted 413.16; waste 9.52%', () => {
    const trip = allocateTripCost(
      6000,
      [
        { id: 'this', dispatchedKg: 100 },
        { id: 'other', dispatchedKg: 50 },
      ],
      'WEIGHT',
    );
    expect(trip).toEqual([
      { id: 'this', allocated: '4000.00' },
      { id: 'other', allocated: '2000.00' },
    ]);
    const r = supplyOrderResult({
      sourcings: [
        { collectedKg: 60, wasteAtPickupKg: 5, pricePerKg: 400 },
        { collectedKg: 45, wasteAtPickupKg: 0, pricePerKg: 250 },
      ],
      deliveryCost: trip[0]!.allocated,
      transitWasteKg: 2,
      deliveredKg: 98,
      rejectedKg: 3,
      pricePerKg: 600,
    });
    expect(r).toEqual({
      collectedKg: '105.000',
      purchaseCost: '35250.00',
      deliveryCost: '4000.00',
      totalCost: '39250.00',
      acceptedKg: '95.000',
      costPerKgAccepted: '413.16',
      unitCostAccepted: '413.1579',
      wasteKg: '10.000',
      wastePct: '9.52',
      revenue: '57000.00',
      profit: '17750.00',
    });
  });

  it('an order to our own store has no revenue or profit, and its stock arrives at the cost per kilogram accepted', () => {
    const r = supplyOrderResult({
      sourcings: [{ collectedKg: 100, wasteAtPickupKg: 0, pricePerKg: 300 }],
      deliveryCost: 1000,
      transitWasteKg: 0,
      deliveredKg: 100,
      rejectedKg: 0,
    });
    expect(r).toMatchObject({
      totalCost: '31000.00',
      acceptedKg: '100.000',
      unitCostAccepted: '310.0000',
      revenue: null,
      profit: null,
    });
  });

  it('a buyer who rejects everything leaves a loss and no cost per kilogram', () => {
    const r = supplyOrderResult({
      sourcings: [{ collectedKg: 50, wasteAtPickupKg: 0, pricePerKg: 400 }],
      deliveryCost: 2000,
      transitWasteKg: 0,
      deliveredKg: 50,
      rejectedKg: 50,
      pricePerKg: 600,
    });
    expect(r).toMatchObject({
      acceptedKg: '0.000',
      costPerKgAccepted: null,
      unitCostAccepted: null,
      revenue: '0.00',
      profit: '-22000.00',
      wastePct: '100.00',
    });
    expect(() =>
      supplyOrderResult({
        sourcings: [],
        deliveryCost: 0,
        transitWasteKg: 0,
        deliveredKg: 5,
        rejectedKg: 6,
      }),
    ).toThrow(/rejected/);
  });

  it('holding waste counts as waste, and waste is shown against what was collected', () => {
    const r = supplyOrderResult({
      sourcings: [{ collectedKg: 200, wasteAtPickupKg: 10, pricePerKg: 100 }],
      deliveryCost: 0,
      transitWasteKg: 4,
      holdingWasteKg: 6,
      deliveredKg: 180,
      rejectedKg: 0,
    });
    expect(r.wasteKg).toBe('20.000');
    expect(r.wastePct).toBe('10.00');
  });

  it('waste above the alert level (a fraction in settings) is flagged, and at exactly the level it is not', () => {
    expect(wasteAboveAlert('10.01', '0.1000')).toBe(true);
    expect(wasteAboveAlert('10.00', '0.1000')).toBe(false);
    expect(wasteAboveAlert(null, '0.1000')).toBe(false);
  });
});

describe('sharing a trip cost', () => {
  it('shares always add up to the cost, however it divides', () => {
    const r = allocateTripCost(
      '100.00',
      [
        { id: 'a', dispatchedKg: 1 },
        { id: 'b', dispatchedKg: 1 },
        { id: 'c', dispatchedKg: 1 },
      ],
      'WEIGHT',
    );
    expect(r.map((x) => x.allocated)).toEqual(['33.33', '33.33', '33.34']);
    expect(
      allocateTripCost(
        100,
        [
          { id: 'a', dispatchedKg: 5 },
          { id: 'b', dispatchedKg: 95 },
        ],
        'EQUAL',
      ).map((x) => x.allocated),
    ).toEqual(['50.00', '50.00']);
  });
  it('by hand: the amounts typed must add up to the trip cost', () => {
    const orders = [
      { id: 'a', dispatchedKg: 1, manual: '4000' },
      { id: 'b', dispatchedKg: 1, manual: '1500' },
    ];
    expect(() => allocateTripCost(6000, orders, 'MANUAL')).toThrow(/add up/);
    expect(allocateTripCost(5500, orders, 'MANUAL').map((x) => x.allocated)).toEqual([
      '4000.00',
      '1500.00',
    ]);
  });
  it('by weight needs weights, and a trip with no orders shares nothing', () => {
    expect(() => allocateTripCost(100, [{ id: 'a', dispatchedKg: 0 }], 'WEIGHT')).toThrow(
      /Record what each order carried/,
    );
    expect(allocateTripCost(100, [], 'WEIGHT')).toEqual([]);
  });
});

describe('sourcing', () => {
  it('good kilograms are collected less pickup waste; an order is sourced when they reach the request', () => {
    expect(goodKg('60', '5')).toBe('55.000');
    expect(isFullySourced(100, '99.999')).toBe(false);
    expect(isFullySourced(100, '100')).toBe(true);
    expect(supplyLineTotal('95', '600')).toBe('57000.00');
  });
});

describe('yield', () => {
  it('per hectare is marketable over the area in hectares; waste is a share of everything harvested', () => {
    expect(plotHectares(5000).toString()).toBe('0.5');
    expect(cycleYield({ marketableQty: 1000, wasteQty: 100, plotAreasM2: [5000, 5000] })).toEqual({
      totalMarketable: '1000.000',
      totalWaste: '100.000',
      perHectare: '1000.000',
      wastePct: '9.1',
    });
    expect(cycleYield({ marketableQty: 0, wasteQty: 0, plotAreasM2: [] })).toMatchObject({
      perHectare: null,
      wastePct: null,
    });
    expect(() => plotHectares(0)).toThrow();
  });
});

describe('nursery, transplanting and treatments', () => {
  it('germination is worked out from germinated over sown', () => {
    expect(germinationPct(95, 100)).toBe('95.0000');
    expect(germinationPct(3, 7)).toBe('42.8571');
    expect(germinationPct(0, 50)).toBe('0.0000');
    expect(() => germinationPct(11, 10)).toThrow(/more than what was sown/);
    expect(() => germinationPct(1, 0)).toThrow();
  });
  it('population is beds times plants per bed', () => {
    expect(totalPopulation(12, 250)).toBe(3000);
    expect(() => totalPopulation(0, 5)).toThrow();
  });
  it('a treatment uses knapsacks times the dose in each, in the product’s own unit', () => {
    expect(treatmentQtyBase(10, 30)).toBe('300.000');
    expect(treatmentQtyBase('2.5', '0.04', 1000)).toBe('100.000');
    expect(treatmentQtyBase(null, 30)).toBeNull();
    expect(() => treatmentQtyBase(0, 30)).toThrow();
  });
});

describe('production cost (docs/05 §16)', () => {
  it('is the cost to date over everything harvested to date, to four decimals', () => {
    expect(productionCostPerKg(50000, 200)).toEqual({ unitCost: '250.0000', costPending: false });
    expect(productionCostPerKg('10000.00', 300)).toEqual({
      unitCost: '33.3333',
      costPending: false,
    });
  });
  it('with nothing spent yet the cost is zero and flagged, so an Admin can set it', () => {
    expect(productionCostPerKg(0, 120)).toEqual({ unitCost: '0.0000', costPending: true });
    expect(() => productionCostPerKg(100, 0)).toThrow(/Nothing has been harvested/);
    expect(() => productionCostPerKg(-1, 10)).toThrow();
  });
  it('an allocation is worth its kilograms at its unit cost, and over-allocation is detected', () => {
    expect(allocationValue('120.5', '250.0000')).toBe('30125.00');
    expect(allocationCheck(200, [120, '30.5'])).toEqual({
      allocated: '150.500',
      remaining: '49.500',
      over: false,
    });
    expect(allocationCheck(200, [150, 60])).toMatchObject({ remaining: '-10.000', over: true });
  });
});

describe('cycle results', () => {
  it('profit is income less cost, also per hectare over the plots used', () => {
    expect(cycleResult('300000', '450000', [5000, 5000])).toEqual({
      cost: '300000.00',
      income: '450000.00',
      profit: '150000.00',
      costPerHectare: '300000.00',
      profitPerHectare: '150000.00',
    });
    expect(cycleResult(100, 40, [])).toMatchObject({ profit: '-60.00', costPerHectare: null });
  });
});

describe('equipment and tasks', () => {
  it('service is due the interval after the last one; unknown when either is missing', () => {
    expect(nextServiceDue('2026-11-01', 90)).toBe('2027-01-30');
    expect(nextServiceDue(null, 90)).toBeNull();
    expect(nextServiceDue('2026-11-01', null)).toBeNull();
  });
  it('a repeating task has a next date until its last date', () => {
    expect(nextOccurrence('2026-12-01', { everyDays: 7 })).toBe('2026-12-08');
    expect(nextOccurrence('2026-12-25', { everyDays: 7, until: '2026-12-31' })).toBeNull();
    expect(nextOccurrence('2026-12-24', { everyDays: 7, until: '2026-12-31' })).toBe('2026-12-31');
    expect(nextOccurrence('2026-12-01', null)).toBeNull();
  });
});

describe('crop cycle lifecycle and farm requests', () => {
  it('a cycle moves forward only: planned, nursery, growing, harvesting, then closed; abandoned from any open state', () => {
    expect(canMoveCycle('PLANNED', 'NURSERY')).toBe(true);
    expect(canMoveCycle('PLANNED', 'GROWING')).toBe(true);
    expect(canMoveCycle('NURSERY', 'GROWING')).toBe(true);
    expect(canMoveCycle('GROWING', 'HARVESTING')).toBe(true);
    expect(canMoveCycle('HARVESTING', 'CLOSED')).toBe(true);
    expect(canMoveCycle('GROWING', 'ABANDONED')).toBe(true);
    expect(canMoveCycle('GROWING', 'NURSERY')).toBe(false);
    expect(canMoveCycle('PLANNED', 'HARVESTING')).toBe(false);
    expect(canMoveCycle('CLOSED', 'GROWING')).toBe(false);
    expect(canMoveCycle('ABANDONED', 'PLANNED')).toBe(false);
    expect(isCycleActive('HARVESTING')).toBe(true);
    expect(isCycleActive('CLOSED')).toBe(false);
  });
  it('requests are checked the way the database will check them', () => {
    const cycle = { plotId: 'p', cropId: 'c', startDate: '2026-11-01' };
    expect(createCycleSchema.safeParse(cycle).success).toBe(true);
    expect(
      createCycleSchema.safeParse({ ...cycle, expectedHarvestDate: '2026-10-01' }).success,
    ).toBe(false);
    expect(cycleStatusSchema.safeParse({ version: 1, status: 'ABANDONED' }).success).toBe(false);
    expect(
      cycleStatusSchema.safeParse({ version: 1, status: 'ABANDONED', reason: 'Flooded' }).success,
    ).toBe(true);
    const nursery = { farmId: 'f', cropId: 'c', sowDate: '2026-11-02', qtySown: 100 };
    expect(createNurseryBatchSchema.safeParse(nursery).success).toBe(true);
    expect(createNurseryBatchSchema.safeParse({ ...nursery, seedProductId: 'p' }).success).toBe(
      false,
    );
    expect(
      createNurseryBatchSchema.safeParse({ ...nursery, seedProductId: 'p', seedQtyBase: '2' })
        .success,
    ).toBe(true);
    expect(createTransplantingSchema.safeParse({ date: '2026-11-10', noOfBeds: 4 }).success).toBe(
      false,
    );
    expect(createPlotSchema.safeParse({ code: 'A-01', areaM2: '0' }).success).toBe(false);
    expect(seedAttributesSchema.safeParse({ purityPct: '101' }).success).toBe(false);
    expect(
      seedAttributesSchema.safeParse({ purityPct: '98.5', germinationRatePct: '92' }).success,
    ).toBe(true);
  });
});

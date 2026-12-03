-- docs/13 #4 and #12: the system books bad debt (an invoice written off) and till cash shortages as expenses.
ALTER TYPE "ExpenseSource" ADD VALUE 'AUTO_BAD_DEBT';
ALTER TYPE "ExpenseSource" ADD VALUE 'AUTO_CASH';

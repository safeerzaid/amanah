-- Payments moved from Razorpay to Stripe Checkout.
-- The columns are renamed rather than dropped and re-added, so any order
-- already stored keeps its row; the values themselves are gateway references
-- that simply belong to the old gateway.

ALTER TABLE "Order" RENAME COLUMN "razorpayOrderId" TO "stripeSessionId";
ALTER TABLE "Order" RENAME COLUMN "razorpayPaymentId" TO "stripePaymentIntentId";

-- A renamed column keeps its unique index, but not a matching name.
ALTER INDEX "Order_razorpayOrderId_key" RENAME TO "Order_stripeSessionId_key";
ALTER INDEX "Order_razorpayPaymentId_key" RENAME TO "Order_stripePaymentIntentId_key";

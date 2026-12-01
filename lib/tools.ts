import { tool } from "ai";
import { z } from "zod";
import { start } from "workflow/api";
import {
  getProducts,
  getProductById,
  getProductStock,
  getCategories,
  getBackOfficeReturns,
  getBackOfficeSupportTickets,
  getBackOfficeStock,
  getBackOfficeSales,
  type GetBackOfficeSupportTicketsParams,
  type GetBackOfficeReturnsParams,
  type GetBackOfficeStockParams,
  type GetBackOfficeSalesParams,
} from "@/lib/api";
import { processReturnWorkflow } from "@/lib/workflows/return-flow";
import {
  runSandboxCommand,
  readSandboxMemory,
  saveSandboxMemory,
} from "@/lib/sandbox";
import type {
  BackOfficeReturnStatus,
  BackOfficeReturnDecision,
  SupportTicketStatus,
  SupportTicketPriority,
  SupportTicketCategory,
} from "@/lib/types";

// ---------------------------------------------------------------------------
// Durable Step Functions for Tools
// ---------------------------------------------------------------------------

export async function searchProductsStep(params: {
  search?: string;
  category?: string;
  page?: number;
  limit?: number;
}) {
  "use step";
  const limit = Math.min(Math.max(params.limit ?? 4, 1), 6);
  const products = await getProducts({
    search: params.search,
    category: params.category,
    page: params.page,
    limit,
  });

  const boundedProducts = products.slice(0, limit).map((p) => ({
    id: p.id,
    name: p.name,
    slug: p.slug,
    price: p.price,
    currency: p.currency,
    category: p.category,
    images: p.images && p.images.length > 0 ? [p.images[0]] : [],
    description: p.description?.slice(0, 160) ?? "",
  }));

  return {
    success: true,
    count: boundedProducts.length,
    products: boundedProducts,
  };
}

export async function getCategoriesStep() {
  "use step";
  const categories = await getCategories();
  return {
    success: true,
    categories,
  };
}

export async function getProductDetailsStep(idOrSlug: string) {
  "use step";
  const [product, stock] = await Promise.all([
    getProductById(idOrSlug),
    getProductStock(idOrSlug).catch(() => null),
  ]);
  return {
    success: true,
    product,
    stock,
  };
}

export async function getSupportTicketsStep(
  params: GetBackOfficeSupportTicketsParams,
) {
  "use step";
  const result = await getBackOfficeSupportTickets(params);
  return {
    success: true,
    tickets: result.data,
    meta: result.meta,
  };
}

export async function getReturnsHistoryStep(
  params: GetBackOfficeReturnsParams,
) {
  "use step";
  const result = await getBackOfficeReturns(params);
  return {
    success: true,
    returns: result.data,
    meta: result.meta,
  };
}

export async function getInventoryStockStep(params: GetBackOfficeStockParams) {
  "use step";
  const result = await getBackOfficeStock(params);
  return {
    success: true,
    stockEntries: result.data,
    meta: result.meta,
  };
}

export async function getSalesAnalyticsStep(params: GetBackOfficeSalesParams) {
  "use step";
  const result = await getBackOfficeSales(params);
  return {
    success: true,
    sales: result.data,
    meta: result.meta,
  };
}

export async function runBashStep(command: string) {
  "use step";
  const start = Date.now();
  const result = await runSandboxCommand(command);
  return {
    success: result.exitCode === 0,
    command,
    stdout: result.stdout,
    stderr: result.stderr,
    exitCode: result.exitCode,
    durationMs: Date.now() - start,
  };
}

export async function saveMemoryStep(content: string) {
  "use step";
  await saveSandboxMemory(content);
  return {
    success: true,
    message: "Memory successfully updated and saved in sandbox storage.",
    savedContent: content,
  };
}

export async function getMemoryStep() {
  "use step";
  const memory = await readSandboxMemory();
  return {
    success: true,
    memory: memory || "No memory saved yet.",
  };
}

// ---------------------------------------------------------------------------
// Shopping Agent Tools
// ---------------------------------------------------------------------------

export const searchProductsTool = tool({
  description:
    "Search and browse the product catalog by keyword or category slug. Returns a small, bounded sample of matching products (max 6). Use this when the customer is searching, browsing, or asking for recommendations. For broad queries like 'show me all products', use this to show a sample or use getAllCategories. Do NOT use this if you need full details for a single known product; use getProductDetails instead.",
  inputSchema: z.object({
    search: z
      .string()
      .optional()
      .describe("Keyword query for product title or description (e.g. 'mug', 'shirt', 'water')"),
    category: z
      .string()
      .optional()
      .describe("Category slug filter (e.g. 'mugs', 'bottles', 't-shirts', 'hoodies')"),
    page: z.number().optional().describe("Page number for pagination"),
    limit: z.number().min(1).max(6).optional().describe("Number of products to return (default 4, max 6)"),
  }),
  execute: async (params) => {
    try {
      return await searchProductsStep(params);
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : "Failed to search products",
        products: [],
      };
    }
  },
});

export const getAllCategoriesTool = tool({
  description:
    "Retrieve the store's current product categories. Use this to discover valid category slugs dynamically from the store catalog.",
  inputSchema: z.object({}),
  execute: async () => {
    try {
      return await getCategoriesStep();
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : "Failed to fetch categories",
        categories: [],
      };
    }
  },
});

export const getProductDetailsTool = tool({
  description:
    "Retrieve complete details, rich description, price, and live stock inventory for a single specific product by its ID or slug (e.g. 'vercel-mug', 'tee-black'). Use this tool when looking up an individual known product or when the customer asks for details, sizes, or stock availability of a specific item, rather than searching/browsing the catalog.",
  inputSchema: z.object({
    idOrSlug: z
      .string()
      .describe("The product ID or slug (e.g. 'vercel-mug', 'prod_123')"),
  }),
  execute: async ({ idOrSlug }) => {
    try {
      return await getProductDetailsStep(idOrSlug);
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : `Product not found: ${idOrSlug}`,
      };
    }
  },
});

export const returnOrderTool = tool({
  description:
    "Process a customer order return. Starts the durable order return workflow which looks up the order, notifies the customer, pre-authorizes the refund, and submits the return filing to the store.",
  inputSchema: z.object({
    orderId: z
      .string()
      .describe("The 5-digit order identifier (e.g. '11111', '22222', '33333', '44444', '55555')"),
    reason: z
      .string()
      .describe("Customer's stated reason for the return (e.g. 'Defective item', 'Wrong size')"),
    items: z
      .array(
        z.object({
          productId: z.string().describe("Product ID to return"),
          quantity: z.number().int().positive().describe("Quantity of the item to return"),
        }),
      )
      .optional()
      .describe("Specific items to return. If omitted, returns all items in the order."),
  }),
  execute: async ({ orderId, reason, items }) => {
    try {
      const run = await start(processReturnWorkflow, [
        {
          orderId,
          reason,
          items,
        },
      ]);
      const result = await run.returnValue;
      return result;
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : "Failed to process return",
        orderId,
      };
    }
  },
});

export const shoppingTools = {
  searchProducts: searchProductsTool,
  getAllCategories: getAllCategoriesTool,
  getProductDetails: getProductDetailsTool,
  returnOrder: returnOrderTool,
};

// ---------------------------------------------------------------------------
// Store Admin Back-Office Tools
// ---------------------------------------------------------------------------

export const getSupportTicketsTool = tool({
  description:
    "Retrieve customer support tickets with optional filters by date range, status, priority, category, assignee, and limit.",
  inputSchema: z.object({
    from: z.string().optional().describe("Start date (YYYY-MM-DD or ISO 8601). Defaults to 30 days before 'to'"),
    to: z.string().optional().describe("End date (YYYY-MM-DD or ISO 8601). Defaults to now"),
    status: z
      .enum(["open", "pending", "resolved", "closed"])
      .optional()
      .describe("Ticket status filter ('open', 'pending', 'resolved', 'closed')"),
    priority: z
      .enum(["low", "normal", "high", "urgent"])
      .optional()
      .describe("Ticket priority filter ('low', 'normal', 'high', 'urgent')"),
    category: z
      .enum([
        "shipping",
        "returns",
        "product_quality",
        "sizing",
        "billing",
        "payment",
        "account",
        "other",
      ])
      .optional()
      .describe("Ticket category filter ('shipping', 'returns', 'product_quality', 'sizing', 'billing', 'payment', 'account', 'other')"),
    assignee: z.string().optional().describe("Staff username (e.g. 'alex')"),
    limit: z.number().min(1).max(500).optional().describe("Max tickets to return (1-500, default 25)"),
  }),
  execute: async (params) => {
    try {
      return await getSupportTicketsStep({
        ...params,
        category: params.category as SupportTicketCategory | undefined,
        status: params.status as SupportTicketStatus | undefined,
        priority: params.priority as SupportTicketPriority | undefined,
      });
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : "Failed to fetch support tickets",
        tickets: [],
      };
    }
  },
});

export const getReturnsHistoryTool = tool({
  description:
    "Retrieve historical customer returns with optional filters by date range, status, decision, and limit. Includes associated order and refund details.",
  inputSchema: z.object({
    from: z.string().optional().describe("Start date (YYYY-MM-DD or ISO 8601)"),
    to: z.string().optional().describe("End date (YYYY-MM-DD or ISO 8601)"),
    status: z
      .enum(["pending", "processing", "completed"])
      .optional()
      .describe("Return status filter ('pending', 'processing', 'completed')"),
    decision: z
      .enum(["approved", "rejected", "needs_info"])
      .optional()
      .describe("Return decision filter ('approved', 'rejected', 'needs_info')"),
    limit: z.number().min(1).max(500).optional().describe("Max returns to return (1-500, default 25)"),
  }),
  execute: async (params) => {
    try {
      return await getReturnsHistoryStep({
        ...params,
        status: params.status as BackOfficeReturnStatus | undefined,
        decision: params.decision as BackOfficeReturnDecision | undefined,
      });
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : "Failed to fetch returns history",
        returns: [],
      };
    }
  },
});

export const getInventoryStockTool = tool({
  description:
    "Retrieve live back-office inventory stock levels with filters for specific products, low-stock items (1-5 units), in-stock items, and pagination.",
  inputSchema: z.object({
    productIds: z.array(z.string()).optional().describe("Array of specific product IDs to filter by"),
    lowStock: z.boolean().optional().describe("When true, filters to low-stock items (1-5 units in stock)"),
    inStock: z.boolean().optional().describe("When true, filters to items with at least 1 unit in stock"),
    page: z.number().optional().describe("Page number for pagination"),
    limit: z.number().min(1).max(200).optional().describe("Items per page (1-200, default 50)"),
  }),
  execute: async (params) => {
    try {
      return await getInventoryStockStep(params);
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : "Failed to fetch inventory stock",
        stockEntries: [],
      };
    }
  },
});

export const getSalesAnalyticsTool = tool({
  description:
    "Retrieve sales and revenue analytics within a date range, with optional single-product filtering. Reports units sold, orders count, revenue, and return metrics.",
  inputSchema: z.object({
    from: z.string().optional().describe("Start date (YYYY-MM-DD or ISO 8601). Defaults to 30 days before 'to'"),
    to: z.string().optional().describe("End date (YYYY-MM-DD or ISO 8601). Defaults to now"),
    productId: z.string().optional().describe("Filter sales analytics for a specific product ID"),
  }),
  execute: async (params) => {
    try {
      return await getSalesAnalyticsStep(params);
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : "Failed to fetch sales analytics",
        sales: [],
      };
    }
  },
});

export const bashTool = tool({
  description:
    "Execute commands or data analysis scripts in the isolated Vercel Sandbox. Use this for performing joins, aggregations, computing return rates, finding low-stock top sellers, or calculating revenue numbers accurately. Supports shell commands (e.g. bash, node, python3) or Python/Node scripts with print outputs.",
  inputSchema: z.object({
    command: z
      .string()
      .describe("Command or script to execute (e.g. `python3 -c '...'`, `node -e '...'`, or shell commands with print statements)"),
  }),
  execute: async ({ command }) => {
    try {
      return await runBashStep(command);
    } catch (error) {
      return {
        success: false,
        command,
        stdout: "",
        stderr: error instanceof Error ? error.message : "Sandbox execution failed",
        exitCode: 1,
        durationMs: 0,
      };
    }
  },
});

export const saveMemoryTool = tool({
  description:
    "Save important business context, employee preferences, operational notes, or user corrections into persistent sandbox memory for future conversations.",
  inputSchema: z.object({
    content: z
      .string()
      .describe("Complete updated persistent memory notes to store across sessions"),
  }),
  execute: async ({ content }) => {
    try {
      return await saveMemoryStep(content);
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : "Failed to save memory",
      };
    }
  },
});

export const getMemoryTool = tool({
  description:
    "Read the current persistent memory context saved in the admin sandbox storage.",
  inputSchema: z.object({}),
  execute: async () => {
    try {
      return await getMemoryStep();
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : "Failed to read memory",
        memory: "",
      };
    }
  },
});

export const adminTools = {
  getSupportTickets: getSupportTicketsTool,
  getReturnsHistory: getReturnsHistoryTool,
  getInventoryStock: getInventoryStockTool,
  getSalesAnalytics: getSalesAnalyticsTool,
  searchProducts: searchProductsTool,
  getAllCategories: getAllCategoriesTool,
  getProductDetails: getProductDetailsTool,
  bash: bashTool,
  saveMemory: saveMemoryTool,
  getMemory: getMemoryTool,
};

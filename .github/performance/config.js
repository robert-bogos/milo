export default {
  "devices": [
    "mobile",
    "desktop"
  ],
  "martechOff": true,
  "pairs": 10,
  "jobsPerPage": 3,
  "minPairs": 7,
  "alpha": 0.05,
  "benchmarkIndexRatio": 0.8,
  "minBenchmarkIndex": 0,
  "maxWaitForLoadMs": 35000,
  "engineTimeoutMinutes": 25,
  "discoveryConcurrency": 3,
  "maxDemoUrls": 2,
  "maxSourceFiles": 300,
  "production": {
    "repository": "adobecom/milo",
    "branch": "main"
  },
  "metrics": {
    "lcp": {
      "label": "LCP",
      "audit": "largest-contentful-paint",
      "unit": "ms",
      "gate": true,
      "relative": 0.1,
      "absolute": 0
    },
    "cls": {
      "label": "CLS",
      "audit": "cumulative-layout-shift",
      "unit": "",
      "gate": true,
      "relative": 0,
      "absolute": 0.005
    },
    "tbt": {
      "label": "TBT",
      "audit": "total-blocking-time",
      "unit": "ms",
      "gate": false,
      "relative": 0.2,
      "absolute": 50
    },
    "fcp": {
      "label": "FCP",
      "audit": "first-contentful-paint",
      "unit": "ms",
      "gate": false,
      "relative": 0.1,
      "absolute": 0
    }
  },
  "greenBands": {
    "lcp": {
      "value": 2500,
      "gate": false
    },
    "cls": {
      "value": 0.1,
      "gate": true
    },
    "tbt": {
      "value": 200,
      "gate": false
    }
  },
  "pages": [
    {
      "id": "acrobat",
      "label": "Acrobat",
      "url": "https://www.adobe.com/acrobat.html"
    },
    {
      "id": "cc-pro",
      "label": "Creative Cloud Pro",
      "url": "https://www.adobe.com/creativecloud/pro.html"
    },
    {
      "id": "business",
      "label": "Adobe for Business",
      "url": "https://business.adobe.com/"
    }
  ]
};

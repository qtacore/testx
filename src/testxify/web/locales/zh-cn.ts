import type en from './en.ts';
import type { TranslationShape } from './en.ts';

const zhCN: TranslationShape<typeof en> = {
  common: {
    absent: '（缺失）',
    loading: '加载中…',
    loadingRepository: '正在加载仓库…',
    loadingCase: '正在加载用例…',
    unknownError: '未知错误',
  },
  app: {
    repositoryFallbackName: 'TestX 仓库',
    tabsLabel: '视图',
    tabs: {
      browse: '浏览',
      review: '审查差异',
    },
    browse: {
      title: '浏览用例',
      description: '在此只读仓库视图中查看 TestX 用例。',
      descriptionWithCount_one: '在此只读仓库视图中查看 {{count}} 个 TestX 用例。',
      descriptionWithCount_other: '在此只读仓库视图中查看 {{count}} 个 TestX 用例。',
      indexLoadFailed: '无法加载仓库索引。',
    },
    review: {
      title: '审查差异',
      description: '比较两个 Git 修订之间的语义变更，包括覆盖情况、字段编辑和仅格式变更。',
    },
    actions: {
      loadAllCases: '加载全部用例',
    },
    loadErrorTitle: '无法加载 testxify',
    summaryLabel: '仓库概览',
    summary: {
      cases: '用例',
      directories: '目录',
      loaded: '已加载',
      matchingFilters: '匹配筛选',
    },
    resizeSidebar: '调整侧边栏大小',
    footer: {
      error: '错误',
      noCases: '暂无用例',
      loadedCount: '已加载 {{loaded}} / {{total}} 个用例',
    },
    errors: {
      indexLoadFailed: '加载仓库索引失败（HTTP {{status}}）',
      caseRootMustBeMapping: '用例文件根节点必须是映射（mapping）',
    },
    language: {
      label: '语言',
    },
  },
  navigator: {
    brandSubtitle: 'TestX 用例浏览器',
    caseNavigation: '用例导航',
    readOnlyBadge: '只读',
    repositoryLoadFailed: '仓库加载失败',
    filtersLabel: '筛选',
    searchLabel: '搜索用例',
    searchPlaceholder: '搜索用例…',
    filters: {
      status: '状态',
      priority: '优先级',
      tag: '标签',
      allStatuses: '全部状态',
      allPriorities: '全部优先级',
      allTags: '全部标签',
    },
    clearFilters: '清除筛选',
    caseTreeLabel: '用例树',
    tree: {
      repositoryLoadFailed: '无法加载仓库。',
      noDirectories: '未找到用例目录。',
      noMatches: '没有符合当前筛选条件的用例。',
      empty: '此仓库暂无用例。',
    },
  },
  caseDetail: {
    welcome: {
      title: '选择一个用例进行查看。',
      description:
        '从左侧树中打开用例以查看其步骤、前置条件和元数据。切换到“审查差异”即可在不离开仓库的情况下比较两个 Git 修订。',
      browse: {
        title: '浏览',
        text: '用例按目录按需加载，因此大型仓库也能快速打开。',
      },
      filter: {
        title: '筛选',
        text: '按状态、优先级、标签或全文在仓库范围内缩小用例范围。',
      },
      review: {
        title: '审查',
        text: '查看覆盖变更、字段编辑、步骤变更以及仅格式差异。',
      },
    },
    meta: {
      priority: '优先级',
      owner: '负责人',
      id: 'ID',
      tags: '标签',
    },
    preconditions: '前置条件',
    steps: '步骤',
    step: {
      action: '操作',
      expect: '预期',
      note: '备注',
    },
    metaSection: '元数据',
    renderErrorTitle: '无法渲染 {{file}}',
  },
  diff: {
    form: {
      rangeLabel: '修订范围',
      submit: '加载差异',
      hint: '使用 <code>base..head</code> 或 <code>base...head</code>（merge-base），例如 <code>main..HEAD</code> 或 <code>HEAD~3...HEAD</code>',
    },
    loading: '正在计算语义差异…',
    error: {
      title: '无法加载语义差异',
      failed: '语义差异计算失败',
      emptyRange: '请输入修订范围，例如 HEAD~1..HEAD',
      requestFailed: '请求失败，HTTP {{status}}',
    },
    summary: {
      added: '新增',
      removed: '移除',
      modified: '修改',
      formatOnly: '仅格式',
    },
    resolvedRange: '解析后的范围：{{base}} .. {{head}}',
    empty: {
      title: '未发现变更',
      description: '没有用例新增、移除、编辑或仅格式变更。',
    },
    coverage: {
      title: '覆盖变更',
      noAdded: '没有新增用例',
      noRemoved: '没有移除用例',
    },
    modified: {
      title: '修改的用例',
      empty: '没有被修改的用例。',
    },
    formatOnly: {
      title: '仅格式变更',
      empty: '没有仅格式变更。',
      note: '这些文件发生了变更但没有语义差异，不影响覆盖率或用例行为。',
    },
    change: {
      field: '字段 {{field}}',
      tags: '标签',
      stepAdded: '新增步骤 {{index}}',
      stepRemoved: '移除步骤 {{index}}',
      stepField: '步骤 {{index}} {{field}}',
      value: '值',
      stepReordered: '步骤重排',
      step: '步骤 {{index}}',
      stepChange: '步骤变更',
      movedFrom: '移动自 {{file}}',
      noFields: '没有详细的字段变更。',
    },
  },
};

export default zhCN;

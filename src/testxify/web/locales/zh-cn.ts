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
    activity: {
      label: '主导航',
      browse: '浏览',
      review: '审查',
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
      description: '在变更用例树中查看新增、删除和修改的用例，并以用例视图检视具体变更。',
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
      descriptionBrowseOnly: '从左侧树中打开用例以查看其步骤、前置条件和元数据。',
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
        text: '在变更用例树和用例视图中查看新增、删除与修改的用例。',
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
      presetsLabel: '快速对比',
      rangeLabel: '修订范围',
      submit: '加载差异',
      hint: '使用 <code>base..head</code> 或 <code>base...head</code>（merge-base），例如 <code>main..HEAD</code>。<code>INDEX</code> 读取暂存区，<code>WORKTREE</code> 读取工作区',
      presets: {
        uncommitted: '未提交',
        staged: '暂存区',
        unstaged: '未暂存',
        lastCommit: '上次提交',
      },
    },
    loading: '正在计算语义差异…',
    error: {
      title: '无法加载语义差异',
      failed: '语义差异计算失败',
      emptyRange: '请输入修订范围，例如 HEAD~1..HEAD',
      requestFailed: '请求失败，HTTP {{status}}',
    },
    summaryFilterLabel: '按变更状态筛选用例',
    kind: {
      added: '新增',
      modified: '修改',
      removed: '删除',
      formatOnly: '仅格式',
    },
    resolvedRange: '解析后的范围：{{base}} .. {{head}}',
    empty: {
      title: '未发现变更',
      description: '没有用例新增、删除、编辑或仅格式变更。',
    },
    tree: {
      label: '变更用例树',
      title: '变更用例',
      clearFilter: '显示全部',
      noMatches: '此分类下没有变更用例。',
    },
    panel: {
      label: '差异审查面板',
    },
    detail: {
      label: '用例变更详情',
      movedFrom: '移动自 {{file}}',
      prev: '上一个变更',
      next: '下一个变更',
    },
    caseDiff: {
      addedNote: '该用例在此修订范围内被新增。',
      removedNote: '该用例在此修订范围内被删除。',
      formatOnlyNote: '该用例仅格式发生变化，没有语义差异。',
      stepAdded: '新增步骤',
      stepRemoved: '删除步骤',
      stepModified: '修改步骤',
      stepMoved: '从步骤 {{index}} 移入',
      otherChanges: '其他变更',
    },
    change: {
      value: '值',
    },
  },
};

export default zhCN;
